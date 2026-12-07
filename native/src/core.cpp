// C++ host core for the DSH CoT optimizer.
// One-shot CLI: reads a JSON request on stdin, writes a JSON response on stdout.
// State, session folding, aggregation, rules, and injection live here.

#include <algorithm>
#include <cctype>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <random>
#include <set>
#include <sstream>
#include <string>
#include <vector>

#include "nlohmann/json.hpp"

using json = nlohmann::json;
namespace fs = std::filesystem;

static constexpr int MAX_RECORDS = 8000;
static constexpr int MAX_RULES_TEXT = 6000;
static constexpr int MIN_GROUP_SAMPLES = 2;

static int64_t nowMs() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

/* ------------------------------------------------------------------ text */

static std::vector<char32_t> decodeUtf8(const std::string& text) {
  std::vector<char32_t> out;
  for (size_t i = 0; i < text.size();) {
    unsigned char c = text[i];
    char32_t cp = 0xFFFD;
    size_t len = 1;
    if (c < 0x80) { cp = c; len = 1; }
    else if ((c & 0xE0) == 0xC0) { cp = c & 0x1F; len = 2; }
    else if ((c & 0xF0) == 0xE0) { cp = c & 0x0F; len = 3; }
    else if ((c & 0xF8) == 0xF0) { cp = c & 0x07; len = 4; }
    if (i + len > text.size()) { out.push_back(0xFFFD); break; }
    for (size_t k = 1; k < len; k++) {
      if ((static_cast<unsigned char>(text[i + k]) & 0xC0) != 0x80) { cp = 0xFFFD; len = k; break; }
      cp = (cp << 6) | (static_cast<unsigned char>(text[i + k]) & 0x3F);
    }
    out.push_back(cp);
    i += len;
  }
  return out;
}

static std::string encodeUtf8(char32_t cp) {
  std::string out;
  if (cp < 0x80) out.push_back(static_cast<char>(cp));
  else if (cp < 0x800) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp < 0x10000) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
  return out;
}

static size_t charCount(const std::string& text) {
  size_t count = 0;
  for (unsigned char c : text) if ((c & 0xC0) != 0x80) count++;
  return count;
}

static std::string utf8Slice(const std::string& text, size_t limit) {
  if (limit == 0) return "";
  size_t count = 0;
  for (size_t i = 0; i < text.size(); i++) {
    if ((static_cast<unsigned char>(text[i]) & 0xC0) != 0x80) {
      if (count == limit) return text.substr(0, i);
      count++;
    }
  }
  return text;
}

static bool isCjk(char32_t cp) { return cp >= 0x4E00 && cp <= 0x9FFF; }

static std::string signatureOf(const std::string& prompt, const std::string& preset) {
  const std::string fallback = preset.empty() ? "default" : preset;
  const auto cps = decodeUtf8(prompt);
  std::string normalized;
  bool inUrl = false;
  bool inTick = false;
  for (size_t i = 0; i < cps.size(); i++) {
    char32_t cp = cps[i];
    if (inTick) {
      if (cp == '`') inTick = false;
      continue;
    }
    if (inUrl) {
      if (cp == ' ' || cp == '\n' || cp == '\t') inUrl = false;
      else continue;
    }
    if (cp == '`') { inTick = true; continue; }
    if ((cp == 'h' || cp == 'H') && i + 4 < cps.size() &&
        (cps[i + 1] == 't' || cps[i + 1] == 'T') &&
        (cps[i + 2] == 't' || cps[i + 2] == 'T') &&
        (cps[i + 3] == 'p' || cps[i + 3] == 'P')) {
      inUrl = true;
      continue;
    }
    if (cp < 128) {
      unsigned char ch = static_cast<unsigned char>(cp);
      if (std::isalnum(ch)) normalized.push_back(static_cast<char>(std::tolower(ch)));
      else if (ch == ' ' || ch == '\n' || ch == '\t' || ch == '#' || ch == '.' || ch == '_' || ch == '-') normalized.push_back(' ');
      else normalized.push_back(' ');
    } else if (isCjk(cp)) {
      normalized += encodeUtf8(cp);
    } else {
      normalized.push_back(' ');
    }
  }
  std::string collapsed;
  bool space = true;
  for (char ch : normalized) {
    if (ch == ' ') {
      if (!space) collapsed.push_back(' ');
      space = true;
    } else {
      collapsed.push_back(ch);
      space = false;
    }
  }
  while (!collapsed.empty() && collapsed.back() == ' ') collapsed.pop_back();
  if (collapsed.empty()) return fallback + "|空任务";

  std::vector<std::string> latin;
  std::string current;
  for (char ch : collapsed) {
    if (std::isalnum(static_cast<unsigned char>(ch)) || ch == '.' || ch == '_' || ch == '-') current.push_back(ch);
    else { if (!current.empty()) latin.push_back(current); current.clear(); }
  }
  if (!current.empty()) latin.push_back(current);

  std::string cjk;
  bool pendingSpace = false;
  for (char32_t cp : decodeUtf8(collapsed)) {
    if (isCjk(cp)) {
      if (pendingSpace && !cjk.empty()) cjk.push_back(' ');
      cjk += encodeUtf8(cp);
      pendingSpace = false;
    } else {
      pendingSpace = true;
    }
  }
  while (!cjk.empty() && cjk.front() == ' ') cjk.erase(cjk.begin());
  while (!cjk.empty() && cjk.back() == ' ') cjk.pop_back();
  std::string key;
  if (charCount(cjk) >= 6) key = utf8Slice(cjk, 24);
  else if (latin.size() >= 3) {
    for (size_t i = 0; i < latin.size() && i < 8; i++) {
      if (i) key += " ";
      key += latin[i];
    }
  } else key = cjk;
  return fallback + "|" + utf8Slice(key, 64);
}

static std::string blockText(const json& content) {
  if (!content.is_array()) return "";
  std::string out;
  bool first = true;
  for (const auto& block : content) {
    if (block.is_object() && block.value("type", "") == "text") {
      if (!first) out += "\n";
      out += block.value("text", "");
      first = false;
    }
  }
  return out;
}

static std::string reasoningText(const json& content) {
  if (!content.is_array()) return "";
  std::string out;
  bool first = true;
  for (const auto& block : content) {
    if (block.is_object() && block.value("type", "") == "reasoning") {
      if (!first) out += "\n";
      out += block.value("text", "");
      first = false;
    }
  }
  return out;
}

static std::string trim(const std::string& text) {
  size_t begin = 0, end = text.size();
  while (begin < end && std::isspace(static_cast<unsigned char>(text[begin]))) begin++;
  while (end > begin && std::isspace(static_cast<unsigned char>(text[end - 1]))) end--;
  return text.substr(begin, end - begin);
}

static std::string fmtNumber(double value) {
  std::ostringstream out;
  if (std::fabs(value - std::round(value)) < 1e-9) out << static_cast<int64_t>(std::llround(value));
  else { out.setf(std::ios::fixed); out.precision(1); out << value; }
  return out.str();
}

static std::string randomRuleId() {
  static std::mt19937_64 rng(std::random_device{}());
  std::uniform_int_distribution<int> hex(0, 15);
  static const char* digits = "0123456789abcdef";
  std::string out = "r-";
  for (int i = 0; i < 8; i++) out.push_back(digits[hex(rng)]);
  return out;
}

static std::string hash32(const std::string& text) {
  uint32_t hash = 0x811c9dc5u;
  for (unsigned char ch : text) {
    hash ^= ch;
    hash *= 0x01000193u;
  }
  std::ostringstream out;
  out << std::hex << hash;
  std::string value = out.str();
  while (value.size() < 8) value.insert(value.begin(), '0');
  return value;
}

/* ----------------------------------------------------------------- state */

static json emptyState() {
  return {
      {"version", 1},
      {"records", json::array()},
      {"rules", json::array()},
      {"ruleStats", json::object()},
      {"settings", {{"autoBackfill", false}, {"promptChars", 200}, {"triggerEnabled", false}, {"hardGuardEnabled", false}, {"hardGuardMode", "warn"}, {"experimentEnabled", false}}},
      {"backfill", {{"status", "idle"}, {"scanned", 0}, {"recorded", 0}, {"failed", 0}, {"startedAt", nullptr}, {"finishedAt", nullptr}}},
  };
}

static json normalizeSettings(const json& raw) {
  json settings = {{"autoBackfill", false}, {"promptChars", 200}, {"triggerEnabled", false}, {"hardGuardEnabled", false}, {"hardGuardMode", "warn"}, {"experimentEnabled", false}};
  if (raw.is_object()) {
    if (raw.contains("autoBackfill") && raw["autoBackfill"].is_boolean()) settings["autoBackfill"] = raw["autoBackfill"];
    if (raw.contains("triggerEnabled") && raw["triggerEnabled"].is_boolean()) settings["triggerEnabled"] = raw["triggerEnabled"];
    if (raw.contains("experimentEnabled") && raw["experimentEnabled"].is_boolean()) settings["experimentEnabled"] = raw["experimentEnabled"];
    if (raw.contains("hardGuardEnabled") && raw["hardGuardEnabled"].is_boolean()) settings["hardGuardEnabled"] = raw["hardGuardEnabled"];
    if (raw.contains("hardGuardMode") && raw["hardGuardMode"].is_string()) {
      const std::string mode = raw["hardGuardMode"].get<std::string>();
      if (mode == "warn" || mode == "cancel") settings["hardGuardMode"] = mode;
    }
    if (raw.contains("promptChars") && raw["promptChars"].is_number()) {
      int value = raw["promptChars"].get<int>();
      settings["promptChars"] = std::max(0, std::min(200, value));
    }
  }
  return settings;
}

static json normalizeRule(const json& raw) {
  if (!raw.is_object()) return nullptr;
  std::string text = trim(raw.value("text", ""));
  if (text.empty()) return nullptr;
  std::string source = raw.value("source", "heuristic");
  if (source != "manual" && source != "model") source = "heuristic";
  bool enabled = raw.value("enabled", false);
  int64_t updatedAt = raw.value("updatedAt", nowMs());
  int64_t createdAt = raw.contains("createdAt") && raw["createdAt"].is_number() ? raw["createdAt"].get<int64_t>() : nowMs();
  json enabledAt = nullptr;
  if (raw.contains("enabledAt") && raw["enabledAt"].is_number()) enabledAt = raw["enabledAt"].get<int64_t>();
  else if (enabled) enabledAt = updatedAt;
  json rule = {
      {"id", raw.value("id", randomRuleId())},
      {"title", raw.value("title", utf8Slice(text, 60))},
      {"text", utf8Slice(text, 1200)},
      {"source", source},
      {"signature", utf8Slice(raw.value("signature", ""), 200)},
      {"override", raw.value("override", false)},
      {"trusted", raw.contains("trusted") && raw["trusted"].is_boolean() ? raw["trusted"].get<bool>() : source == "manual"},
      {"enabled", enabled},
      {"enabledAt", enabledAt},
      {"createdAt", createdAt},
      {"updatedAt", updatedAt},
  };
  return rule;
}

static json loadState(const std::string& path) {
  json state = emptyState();
  if (!fs::exists(path)) return state;
  std::ifstream stream(path);
  if (!stream) return state;
  try {
    json parsed;
    stream >> parsed;
    if (!parsed.is_object()) return state;
    if (parsed.contains("records") && parsed["records"].is_array()) state["records"] = parsed["records"];
    if (parsed.contains("rules") && parsed["rules"].is_array()) {
      json rules = json::array();
      for (const auto& item : parsed["rules"]) {
        json rule = normalizeRule(item);
        if (!rule.is_null()) rules.push_back(rule);
      }
      state["rules"] = rules;
    }
    state["settings"] = normalizeSettings(parsed.value("settings", json::object()));
    if (parsed.contains("ruleStats") && parsed["ruleStats"].is_object()) state["ruleStats"] = parsed["ruleStats"];
    if (parsed.contains("backfill") && parsed["backfill"].is_object()) {
      for (auto it = parsed["backfill"].begin(); it != parsed["backfill"].end(); ++it) state["backfill"][it.key()] = it.value();
    }
  } catch (...) {
    return emptyState();
  }
  return state;
}

static void saveState(const std::string& path, const json& state) {
  std::error_code dirError;
  fs::create_directories(fs::path(path).parent_path(), dirError);
  std::string temporary = path + "." + std::to_string(nowMs()) + ".tmp";
  {
    std::ofstream stream(temporary, std::ios::binary | std::ios::trunc);
    if (!stream) {
      const int code = errno;
      throw std::runtime_error("cannot write state: " + temporary + " (errno " + std::to_string(code) + ": " + std::strerror(code) + ")");
    }
    stream << state.dump(2) << "\n";
  }
  std::error_code error;
  fs::remove(path, error);
  fs::rename(temporary, path, error);
  if (error) throw std::runtime_error("cannot replace state: " + error.message());
}

/* --------------------------------------------------------------- records */

static int64_t num(const json& value, const char* key, int64_t fallback = 0) {
  if (value.is_object() && value.contains(key) && value[key].is_number()) return value[key].get<int64_t>();
  return fallback;
}

static std::string text(const json& value, const char* key, const std::string& fallback = "") {
  if (value.is_object() && value.contains(key) && value[key].is_string()) return value[key].get<std::string>();
  return fallback;
}

static int64_t totalTokens(const json& record) {
  const json& tokens = record.value("tokens", json::object());
  return num(tokens, "input") + num(tokens, "cacheRead") + num(tokens, "cacheWrite") + num(tokens, "output");
}

static std::string bucketKey(int64_t steps) {
  if (steps <= 5) return "le5";
  if (steps <= 10) return "6-10";
  if (steps <= 20) return "11-20";
  return "gt20";
}

static std::string bucketLabel(const std::string& key) {
  if (key == "le5") return "≤5 步";
  if (key == "6-10") return "6–10 步";
  if (key == "11-20") return "11–20 步";
  return ">20 步";
}

static json foldSession(const std::string& sessionId, const json& header, const json& events, const std::string& source, int promptChars) {
  struct TurnState {
    int64_t start = 0;
    int64_t end = 0;
    int64_t steps = 0;
    int64_t input = 0, output = 0, cacheRead = 0, cacheWrite = 0, reasoning = 0;
    int64_t reasoningChars = 0, answerChars = 0, toolCalls = 0, toolFailures = 0, retries = 0;
    std::map<std::string, int64_t> tools;
    std::string prompt, provider, model, outcome = "unknown";
  };
  std::map<int64_t, TurnState> turns;
  int64_t currentTurn = -1;
  auto stateOf = [&](int64_t turn) -> TurnState& { return turns[turn]; };

  for (const auto& event : events) {
    if (!event.is_object()) continue;
    const json data = event.value("data", json::object());
    const std::string type = event.value("type", "");
    if (type == "turn/start") {
      currentTurn = num(data, "turn", -1);
      stateOf(currentTurn).start = num(event, "time");
      continue;
    }
    int64_t turn = data.contains("turn") && data["turn"].is_number() ? data["turn"].get<int64_t>() : currentTurn;
    if (turn < 0) continue;
    TurnState& state = stateOf(turn);
    if (type == "step/start") state.steps++;
    else if (type == "assistant/message") {
      if (data.contains("usage") && data["usage"].is_object()) {
        const json& usage = data["usage"];
        state.input += num(usage, "inputTokens");
        state.output += num(usage, "outputTokens");
        state.cacheRead += num(usage, "cacheReadTokens");
        state.cacheWrite += num(usage, "cacheWriteTokens");
        state.reasoning += num(usage, "reasoningTokens");
      }
      const json message = data.value("message", json::object());
      const json content = message.value("content", json::array());
      state.reasoningChars += charCount(reasoningText(content));
      state.answerChars += charCount(blockText(content));
      const json messageSource = message.value("source", json::object());
      if (messageSource.contains("provider") && messageSource["provider"].is_string()) state.provider = messageSource["provider"];
      if (messageSource.contains("model") && messageSource["model"].is_string()) state.model = messageSource["model"];
    } else if (type == "assistant/attempt") state.retries++;
    else if (type == "tool/call") {
      state.toolCalls++;
      state.tools[data.value("name", "unknown")]++;
    } else if (type == "tool/result") {
      const json message = data.value("message", json::object());
      if ((message.is_object() && message.value("isError", false)) || data.contains("error")) state.toolFailures++;
    } else if (type == "user/message") {
      const json userSource = data.value("source", json::object());
      if (state.prompt.empty() && userSource.value("kind", "") == "user") {
        std::string content = trim(blockText(data.value("content", json::array())));
        if (!content.empty()) state.prompt = utf8Slice(content, 500);
      }
    } else if (type == "request/header") {
      const json config = data.value("header", json::object()).value("config", json::object());
      if (config.contains("provider") && config["provider"].is_string()) state.provider = config["provider"];
      if (config.contains("model") && config["model"].is_string()) state.model = config["model"];
    } else if (type == "turn/end") {
      state.end = num(event, "time");
      state.outcome = data.value("reason", json::object()).value("kind", "unknown");
      currentTurn = -1;
    }
  }

  const std::string preset = header.value("agentPreset", "");
  const std::string origin = header.value("origin", "") == "subagent" ? "subagent" : "main";
  json records = json::array();
  for (const auto& [turn, state] : turns) {
    if (state.end == 0) continue;
    std::string fullPrompt = state.prompt.empty() ? origin + " turn " + std::to_string(turn) : state.prompt;
    std::string storedPrompt = promptChars <= 0 ? "" : utf8Slice(fullPrompt, promptChars);
    json tools = json::object();
    for (const auto& [name, count] : state.tools) tools[name] = count;
    records.push_back({
        {"id", sessionId + "#" + std::to_string(turn)},
        {"sessionId", sessionId},
        {"turn", turn},
        {"createdAt", state.start != 0 ? state.start : state.end},
        {"endedAt", state.end},
        {"durationMs", state.start == 0 ? 0 : std::max<int64_t>(0, state.end - state.start)},
        {"preset", preset},
        {"origin", origin},
        {"provider", state.provider},
        {"model", state.model},
        {"signature", signatureOf(fullPrompt, preset)},
        {"prompt", storedPrompt},
        {"tokens", {{"input", state.input}, {"output", state.output}, {"cacheRead", state.cacheRead}, {"cacheWrite", state.cacheWrite}, {"reasoning", state.reasoning}}},
        {"path", {{"steps", state.steps}, {"toolCalls", state.toolCalls}, {"toolFailures", state.toolFailures}, {"retries", state.retries}, {"reasoningChars", state.reasoningChars}, {"answerChars", state.answerChars}, {"tools", tools}}},
        {"outcome", state.outcome},
        {"source", source},
    });
  }
  return records;
}

/* ------------------------------------------------------------ analytics */

static json aggregate(const json& records) {
  struct Group {
    std::string signature;
    int64_t turns = 0, tokens = 0, input = 0, output = 0, cacheRead = 0, steps = 0, reasoningChars = 0, toolCalls = 0, toolFailures = 0;
    std::map<std::string, std::map<std::string, int64_t>> buckets;  // id -> turns/tokens/steps
    std::set<std::string> models;
    int64_t main = 0, subagent = 0;
    json samples = json::array();
  };
  std::map<std::string, Group> groups;
  std::set<std::string> sessions;
  json totals = {{"turns", 0}, {"tokens", 0}, {"input", 0}, {"output", 0}, {"cacheRead", 0}, {"steps", 0}, {"reasoningChars", 0}, {"toolCalls", 0}, {"toolFailures", 0}};

  for (const auto& record : records) {
    if (!record.is_object()) continue;
    const std::string signature = text(record, "signature", "未分类");
    Group& group = groups[signature];
    group.signature = signature;
    int64_t tokens = totalTokens(record);
    const json& tokenValues = record.value("tokens", json::object());
    const json& path = record.value("path", json::object());
    group.turns++;
    group.tokens += tokens;
    group.input += num(tokenValues, "input");
    group.output += num(tokenValues, "output");
    group.cacheRead += num(tokenValues, "cacheRead");
    group.steps += num(path, "steps");
    group.reasoningChars += num(path, "reasoningChars");
    group.toolCalls += num(path, "toolCalls");
    group.toolFailures += num(path, "toolFailures");
    if (!text(record, "provider").empty() || !text(record, "model").empty()) group.models.insert(text(record, "provider") + "/" + text(record, "model"));
    if (text(record, "origin", "main") == "subagent") group.subagent++; else group.main++;
    group.samples.push_back({
        {"id", text(record, "id")},
        {"turn", num(record, "turn")},
        {"endedAt", num(record, "endedAt")},
        {"origin", text(record, "origin")},
        {"model", text(record, "provider").empty() && text(record, "model").empty() ? "" : text(record, "provider") + "/" + text(record, "model")},
        {"steps", num(path, "steps")},
        {"tokens", tokens},
        {"prompt", utf8Slice(text(record, "prompt"), 60)},
    });
    std::string bucket = bucketKey(num(path, "steps"));
    auto& values = group.buckets[bucket];
    values["turns"]++;
    values["tokens"] += tokens;
    values["steps"] += num(path, "steps");

    totals["turns"] = totals["turns"].get<int64_t>() + 1;
    totals["tokens"] = totals["tokens"].get<int64_t>() + tokens;
    totals["input"] = totals["input"].get<int64_t>() + num(tokenValues, "input");
    totals["output"] = totals["output"].get<int64_t>() + num(tokenValues, "output");
    totals["cacheRead"] = totals["cacheRead"].get<int64_t>() + num(tokenValues, "cacheRead");
    totals["steps"] = totals["steps"].get<int64_t>() + num(path, "steps");
    totals["reasoningChars"] = totals["reasoningChars"].get<int64_t>() + num(path, "reasoningChars");
    totals["toolCalls"] = totals["toolCalls"].get<int64_t>() + num(path, "toolCalls");
    totals["toolFailures"] = totals["toolFailures"].get<int64_t>() + num(path, "toolFailures");
    sessions.insert(text(record, "sessionId"));
  }

  json list = json::array();
  for (auto& [signature, group] : groups) {
    json buckets = json::array();
    for (const auto& [id, values] : group.buckets) {
      int64_t turns = values.at("turns");
      buckets.push_back({
          {"id", id},
          {"turns", turns},
          {"avgTokens", static_cast<int64_t>(std::llround(static_cast<double>(values.at("tokens")) / turns))},
          {"avgSteps", std::round(static_cast<double>(values.at("steps")) / turns * 10) / 10},
      });
    }
    std::sort(buckets.begin(), buckets.end(), [](const json& a, const json& b) { return a["avgTokens"].get<int64_t>() < b["avgTokens"].get<int64_t>(); });
    std::sort(group.samples.begin(), group.samples.end(), [](const json& a, const json& b) { return a["endedAt"].get<int64_t>() > b["endedAt"].get<int64_t>(); });
    json models = json::array();
    for (const auto& model : group.models) models.push_back(model);
    json samples = json::array();
    for (size_t i = 0; i < group.samples.size() && i < 3; i++) samples.push_back(group.samples[i]);
    list.push_back({
        {"signature", signature},
        {"turns", group.turns},
        {"avgTokens", static_cast<int64_t>(std::llround(static_cast<double>(group.tokens) / group.turns))},
        {"avgInput", static_cast<int64_t>(std::llround(static_cast<double>(group.input) / group.turns))},
        {"avgOutput", static_cast<int64_t>(std::llround(static_cast<double>(group.output) / group.turns))},
        {"avgCacheRead", static_cast<int64_t>(std::llround(static_cast<double>(group.cacheRead) / group.turns))},
        {"avgSteps", std::round(static_cast<double>(group.steps) / group.turns * 10) / 10},
        {"avgReasoningChars", static_cast<int64_t>(std::llround(static_cast<double>(group.reasoningChars) / group.turns))},
        {"failureRate", group.toolCalls == 0 ? 0.0 : std::round(static_cast<double>(group.toolFailures) / group.toolCalls * 100) / 100},
        {"avgToolCalls", std::round(static_cast<double>(group.toolCalls) / group.turns * 10) / 10},
        {"models", models},
        {"origins", {{"main", group.main}, {"subagent", group.subagent}}},
        {"samples", samples},
        {"buckets", buckets},
    });
  }
  std::sort(list.begin(), list.end(), [](const json& a, const json& b) {
    if (a["turns"].get<int64_t>() != b["turns"].get<int64_t>()) return a["turns"].get<int64_t>() > b["turns"].get<int64_t>();
    return a["avgTokens"].get<int64_t>() > b["avgTokens"].get<int64_t>();
  });
  return {{"groups", list}, {"totals", totals}, {"sessions", sessions.size()}};
}

static json heuristicRules(const json& records) {
  const json aggregated = aggregate(records);
  const json groups = aggregated["groups"];
  json rules = json::array();
  auto add = [&](const std::string& id, const std::string& title, const std::string& ruleText, const std::string& signature) {
    int64_t stamp = nowMs();
    rules.push_back({
        {"id", "h-" + hash32(id)},
        {"title", title},
        {"text", ruleText},
        {"source", "heuristic"},
        {"signature", signature},
        {"override", false},
        {"trusted", false},
        {"enabled", false},
        {"enabledAt", nullptr},
        {"createdAt", stamp},
        {"updatedAt", stamp},
    });
  };

  for (const auto& group : groups) {
    if (group["turns"].get<int64_t>() < MIN_GROUP_SAMPLES) continue;
    std::vector<json> viable;
    for (const auto& bucket : group["buckets"]) if (bucket["turns"].get<int64_t>() >= 2) viable.push_back(bucket);
    if (viable.size() >= 2) {
      const json& best = viable.front();
      const json& worst = viable.back();
      int64_t bestAvg = best["avgTokens"].get<int64_t>();
      int64_t worstAvg = worst["avgTokens"].get<int64_t>();
      if (bestAvg > 0 && worstAvg > bestAvg * 1.25) {
        int saved = static_cast<int>(std::llround((1.0 - static_cast<double>(bestAvg) / worstAvg) * 100));
        add("short-path:" + group["signature"].get<std::string>(), "优先短路径",
            "任务「" + group["signature"].get<std::string>() + "」：" + bucketLabel(best["id"].get<std::string>()) +
                "的路径平均 " + std::to_string(bestAvg) + " token，比" + bucketLabel(worst["id"].get<std::string>()) +
                "的 " + std::to_string(worstAvg) + " token 低约 " + std::to_string(saved) + "%。先用最少步骤完成探索，再按需展开。",
            group["signature"].get<std::string>());
        continue;
      }
    }
    int64_t avgReasoning = group["avgReasoningChars"].get<int64_t>();
    if (avgReasoning > 4000 && group["avgSteps"].get<double>() >= 8) {
      add("long-cot:" + group["signature"].get<std::string>(), "压缩思维链",
          "任务「" + group["signature"].get<std::string>() + "」平均 " + std::to_string(avgReasoning) + " 字符推理、" +
              std::to_string(group["avgSteps"].get<double>()) + " 步；推理占比高时，优先给出结论式计划并减少重复权衡。",
          group["signature"].get<std::string>());
    }
    if (group["failureRate"].get<double>() >= 0.05) {
      add("failures:" + group["signature"].get<std::string>(), "先验证再执行",
          "任务「" + group["signature"].get<std::string>() + "」的工具失败率约 " +
              std::to_string(static_cast<int>(std::llround(group["failureRate"].get<double>() * 100))) +
              "%。执行命令前先确认路径/参数，失败后先读错误再重试。",
          group["signature"].get<std::string>());
    }
    int64_t avgCacheRead = group["avgCacheRead"].get<int64_t>();
    if (avgCacheRead > 0 && avgCacheRead > group["avgInput"].get<int64_t>() / 2) {
      add("cache:" + group["signature"].get<std::string>(), "复用已有上下文",
          "任务「" + group["signature"].get<std::string>() + "」的平均缓存读取约 " + std::to_string(avgCacheRead) +
              " token。避免重复读取同一文件或重建已有一致上下文。",
          group["signature"].get<std::string>());
    }
  }

  const json& totals = aggregated["totals"];
  int64_t toolCalls = totals["toolCalls"].get<int64_t>();
  int64_t toolFailures = totals["toolFailures"].get<int64_t>();
  if (toolCalls > 10 && static_cast<double>(toolFailures) / toolCalls >= 0.05) {
    add("global-failures", "全局：减少工具失败",
        "全部记录的工具失败率约 " + std::to_string(static_cast<int>(std::llround(static_cast<double>(toolFailures) / toolCalls * 100))) +
            "%。批量执行前先验证关键参数，失败时先查看错误输出。",
        "");
  }
  int64_t turns = totals["turns"].get<int64_t>();
  if (turns >= 5 && static_cast<double>(totals["reasoningChars"].get<int64_t>()) / turns > 5000) {
    add("global-reasoning", "全局：控制推理长度",
        "平均每轮推理约 " + std::to_string(static_cast<int64_t>(std::llround(static_cast<double>(totals["reasoningChars"].get<int64_t>()) / turns))) +
            " 字符。对确定性任务先列简短计划，避免重复权衡同一问题。",
        "");
  }
  json limited = json::array();
  for (size_t i = 0; i < rules.size() && i < 10; i++) limited.push_back(rules[i]);
  return limited;
}

/* ----------------------------------------------------------------- rules */

static int sourceOrder(const std::string& source) {
  if (source == "manual") return 0;
  if (source == "model") return 1;
  return 2;
}

static json viewRules(const json& state) {
  json rules = state["rules"];
  std::sort(rules.begin(), rules.end(), [](const json& a, const json& b) {
    int left = sourceOrder(a.value("source", "heuristic"));
    int right = sourceOrder(b.value("source", "heuristic"));
    if (left != right) return left < right;
    return a.value("updatedAt", int64_t(0)) > b.value("updatedAt", int64_t(0));
  });
  return rules;
}

static json effectiveRules(const json& state) {
  json enabled = json::array();
  for (const auto& rule : state["rules"]) if (rule.value("enabled", false)) enabled.push_back(rule);
  std::sort(enabled.begin(), enabled.end(), [](const json& a, const json& b) {
    bool leftOverride = a.value("override", false);
    bool rightOverride = b.value("override", false);
    if (leftOverride != rightOverride) return rightOverride;
    int left = sourceOrder(a.value("source", "heuristic"));
    int right = sourceOrder(b.value("source", "heuristic"));
    if (left != right) return left < right;
    return a.value("createdAt", int64_t(0)) < b.value("createdAt", int64_t(0));
  });
  json trusted = json::array();
  int64_t untrusted = 0;
  for (const auto& rule : enabled) {
    if (rule.value("trusted", false)) trusted.push_back(rule);
    else untrusted++;
  }
  std::vector<json> overrides;
  for (const auto& rule : trusted) if (rule.value("override", false)) overrides.push_back(rule);
  json effective = json::array();
  int64_t suppressed = 0;
  for (const auto& rule : trusted) {
    bool block = false;
    if (!rule.value("override", false)) {
      for (const auto& override : overrides) {
        std::string signature = override.value("signature", "");
        if (signature.empty() || signature == rule.value("signature", "")) { block = true; break; }
      }
    }
    if (block) suppressed++;
    else effective.push_back(rule);
  }
  return {{"effective", effective}, {"suppressed", suppressed}, {"untrusted", untrusted}};
}

static json injection(const json& state) {
  const json effective = effectiveRules(state);
  const json rules = effective["effective"];
  int64_t suppressed = effective["suppressed"].get<int64_t>();
  int64_t untrusted = effective["untrusted"].get<int64_t>();
  if (rules.empty()) {
    return {{"text", ""}, {"chars", 0}, {"limit", MAX_RULES_TEXT}, {"truncated", false}, {"enabled", 0}, {"suppressed", suppressed}, {"untrusted", untrusted}};
  }
  std::string raw = "自优化规则（来自历史 token 统计，按优先级排列）：";
  for (const auto& rule : rules) raw += "\n- " + rule.value("text", "");
  std::string limited = utf8Slice(raw, MAX_RULES_TEXT);
  return {
      {"text", limited},
      {"chars", charCount(raw)},
      {"limit", MAX_RULES_TEXT},
      {"truncated", raw.size() > limited.size()},
      {"enabled", rules.size()},
      {"suppressed", suppressed},
      {"untrusted", untrusted},
  };
}

static json ruleEffects(const json& state, const json& records) {
  json effects = json::object();
  const json effective = effectiveRules(state)["effective"];
  for (const auto& rule : effective) {
    int64_t enabledAt = rule.contains("enabledAt") && rule["enabledAt"].is_number()
                            ? rule["enabledAt"].get<int64_t>()
                            : rule.value("createdAt", int64_t(0));
    std::string signature = rule.value("signature", "");
    int64_t beforeTurns = 0, afterTurns = 0, beforeTokens = 0, afterTokens = 0;
    int64_t overallTurns = 0, overallTokens = 0;
    for (const auto& record : records) {
      if (!signature.empty() && record.value("signature", "") != signature) continue;
      int64_t endedAt = record.value("endedAt", int64_t(0));
      overallTurns++;
      overallTokens += totalTokens(record);
      if (endedAt < enabledAt) { beforeTurns++; beforeTokens += totalTokens(record); }
      else { afterTurns++; afterTokens += totalTokens(record); }
    }
    json beforeAvg = beforeTurns == 0 ? json(nullptr) : json(static_cast<int64_t>(std::llround(static_cast<double>(beforeTokens) / beforeTurns)));
    json afterAvg = afterTurns == 0 ? json(nullptr) : json(static_cast<int64_t>(std::llround(static_cast<double>(afterTokens) / afterTurns)));
    json delta = nullptr;
    if (!beforeAvg.is_null() && !afterAvg.is_null() && beforeAvg.get<int64_t>() > 0) {
      delta = static_cast<int64_t>(std::llround((static_cast<double>(afterAvg.get<int64_t>()) / beforeAvg.get<int64_t>() - 1) * 100));
    }
    const std::string id = rule.value("id", "");
    const json stats = state["ruleStats"].contains(id) && state["ruleStats"][id].is_object()
                           ? state["ruleStats"][id]
                           : json::object();
    const int64_t triggeredTurns = stats.value("triggeredTurns", int64_t(0));
    json triggeredAvg = nullptr;
    json triggeredDelta = nullptr;
    if (triggeredTurns > 0) {
      triggeredAvg = static_cast<int64_t>(std::llround(static_cast<double>(stats.value("tokens", int64_t(0))) / triggeredTurns));
      if (overallTurns > 0 && overallTokens > 0) {
        const int64_t overallAvg = static_cast<int64_t>(std::llround(static_cast<double>(overallTokens) / overallTurns));
        if (overallAvg > 0) triggeredDelta = static_cast<int64_t>(std::llround((static_cast<double>(triggeredAvg.get<int64_t>()) / overallAvg - 1) * 100));
      }
    }
    const int64_t treatmentTurns = stats.value("treatmentTurns", int64_t(0));
    const int64_t controlTurns = stats.value("controlTurns", int64_t(0));
    json treatmentAvg = nullptr;
    json controlAvg = nullptr;
    json abDelta = nullptr;
    if (treatmentTurns > 0) treatmentAvg = static_cast<int64_t>(std::llround(static_cast<double>(stats.value("treatmentTokens", int64_t(0))) / treatmentTurns));
    if (controlTurns > 0) controlAvg = static_cast<int64_t>(std::llround(static_cast<double>(stats.value("controlTokens", int64_t(0))) / controlTurns));
    if (!treatmentAvg.is_null() && !controlAvg.is_null() && controlAvg.get<int64_t>() > 0) {
      abDelta = static_cast<int64_t>(std::llround((static_cast<double>(treatmentAvg.get<int64_t>()) / controlAvg.get<int64_t>() - 1) * 100));
    }
    effects[id] = {
        {"scope", signature.empty() ? "global" : "group"},
        {"enabledAt", enabledAt},
        {"beforeTurns", beforeTurns},
        {"beforeAvg", beforeAvg},
        {"afterTurns", afterTurns},
        {"afterAvg", afterAvg},
        {"deltaPct", delta},
        {"triggeredTurns", triggeredTurns},
        {"triggeredAvg", triggeredAvg},
        {"triggeredDeltaPct", triggeredDelta},
        {"treatmentTurns", treatmentTurns},
        {"treatmentAvg", treatmentAvg},
        {"controlTurns", controlTurns},
        {"controlAvg", controlAvg},
        {"abDeltaPct", abDelta},
    };
  }
  return effects;
}

static json recentRecords(const json& records) {
  std::vector<json> list;
  for (const auto& record : records) list.push_back(record);
  std::sort(list.begin(), list.end(), [](const json& a, const json& b) { return a.value("endedAt", int64_t(0)) > b.value("endedAt", int64_t(0)); });
  json out = json::array();
  for (size_t i = 0; i < list.size() && i < 80; i++) {
    const json& record = list[i];
    out.push_back({
        {"id", record.value("id", "")},
        {"sessionId", record.value("sessionId", "")},
        {"turn", num(record, "turn")},
        {"signature", record.value("signature", "")},
        {"provider", record.value("provider", "")},
        {"model", record.value("model", "")},
        {"origin", record.value("origin", "")},
        {"totalTokens", totalTokens(record)},
        {"input", num(record.value("tokens", json::object()), "input")},
        {"output", num(record.value("tokens", json::object()), "output")},
        {"steps", num(record.value("path", json::object()), "steps")},
        {"toolCalls", num(record.value("path", json::object()), "toolCalls")},
        {"toolFailures", num(record.value("path", json::object()), "toolFailures")},
        {"reasoningChars", num(record.value("path", json::object()), "reasoningChars")},
        {"outcome", record.value("outcome", "")},
        {"source", record.value("source", "")},
        {"endedAt", num(record, "endedAt")},
        {"prompt", utf8Slice(record.value("prompt", ""), 80)},
    });
  }
  return out;
}

/* ------------------------------------------------------------- commands */

static json panelState(const json& state, const std::string& range) {
  json selected = json::array();
  int64_t now = nowMs();
  for (const auto& record : state["records"]) {
    int64_t endedAt = record.value("endedAt", int64_t(0));
    if (range == "7d" && endedAt < now - 7LL * 86400000) continue;
    if (range == "30d" && endedAt < now - 30LL * 86400000) continue;
    selected.push_back(record);
  }
  const json aggregated = aggregate(selected);
  return {
      {"range", range},
      {"totals", aggregated["totals"]},
      {"sessions", aggregated["sessions"]},
      {"records", selected.size()},
      {"totalRecords", state["records"].size()},
      {"settings", state["settings"]},
      {"groups", aggregated["groups"]},
      {"rules", viewRules(state)},
      {"injection", injection(state)},
      {"ruleEffects", ruleEffects(state, state["records"])},
      {"recent", recentRecords(selected)},
      {"backfill", state["backfill"]},
  };
}

static json statsText(const json& state, const std::string& task) {
  const json aggregated = aggregate(state["records"]);
  std::string text = "共 " + std::to_string(aggregated["totals"]["turns"].get<int64_t>()) + " 轮、" +
                     std::to_string(aggregated["totals"]["tokens"].get<int64_t>()) + " token。任务组（最多 20 个）：";
  int shown = 0;
  for (const auto& group : aggregated["groups"]) {
    std::string signature = group.value("signature", "");
    if (!task.empty() && signature.find(task) == std::string::npos) continue;
    if (shown >= 20) break;
    text += "\n- " + signature + "：" + std::to_string(group["turns"].get<int64_t>()) + " 轮，平均 " +
            std::to_string(group["avgTokens"].get<int64_t>()) + " token，平均 " + fmtNumber(group["avgSteps"].get<double>()) +
            " 步，推理 " + std::to_string(group["avgReasoningChars"].get<int64_t>()) + " 字符；路径：";
    bool first = true;
    for (const auto& bucket : group["buckets"]) {
      if (!first) text += "，";
      text += bucketLabel(bucket["id"].get<std::string>()) + " " + std::to_string(bucket["avgTokens"].get<int64_t>()) + " token";
      first = false;
    }
    shown++;
  }
  return {{"text", text}, {"groups", aggregated["groups"]}, {"totals", aggregated["totals"]}};
}

static json dispatch(const std::string& command, const json& input) {
  std::string path = input.value("statePath", "");
  if (path.empty()) throw std::runtime_error("missing statePath");
  json state = loadState(path);
  auto save = [&]() { saveState(path, state); };

  if (command == "migrate") {
    std::string from = input.value("from", "");
    if (from.empty()) throw std::runtime_error("missing from");
    json source = loadState(from);
    saveState(path, source);
    return {{"records", source["records"].size()}, {"rules", source["rules"].size()}};
  }
  if (command == "fold") {
    std::string sessionId = input.value("sessionId", "");
    json header = input.value("header", json::object());
    json events = input.value("events", json::array());
    std::string source = input.value("source", "backfill");
    int promptChars = input.contains("promptChars") ? input["promptChars"].get<int>() : state["settings"].value("promptChars", 200);
    return {{"records", foldSession(sessionId, header, events, source, promptChars)}};
  }
  if (command == "ingest") {
    std::string sessionId = input.value("sessionId", "");
    json header = input.value("header", json::object());
    json events = input.value("events", json::array());
    std::string source = input.value("source", "backfill");
    int promptChars = input.contains("promptChars") ? input["promptChars"].get<int>() : state["settings"].value("promptChars", 200);
    json incoming = foldSession(sessionId, header, events, source, promptChars);
    std::map<std::string, json> records;
    for (const auto& record : state["records"]) records[record.value("id", "")] = record;
    int64_t added = 0;
    for (const auto& record : incoming) {
      std::string id = record.value("id", "");
      if (!records.count(id)) added++;
      records[id] = record;
    }
    json merged = json::array();
    for (const auto& [id, record] : records) merged.push_back(record);
    while (merged.size() > MAX_RECORDS) merged.erase(merged.begin());
    state["records"] = merged;
    save();
    return {{"added", added}, {"records", merged.size()}};
  }
  if (command == "panel") return panelState(state, input.value("range", "all"));
  if (command == "stats") return statsText(state, input.value("task", ""));
  if (command == "match") {
    const std::string prompt = input.value("prompt", "");
    const std::string preset = input.value("preset", "");
    const std::string signature = signatureOf(prompt, preset);
    std::vector<json> exact;
    std::vector<json> global;
    for (const auto& rule : state["rules"]) {
      if (!rule.value("enabled", false) || !rule.value("trusted", false)) continue;
      const std::string ruleSignature = rule.value("signature", "");
      if (ruleSignature == signature) exact.push_back(rule);
      else if (ruleSignature.empty()) global.push_back(rule);
    }
    auto orderRules = [](std::vector<json>& rules) {
      std::sort(rules.begin(), rules.end(), [](const json& a, const json& b) {
        int left = sourceOrder(a.value("source", "heuristic"));
        int right = sourceOrder(b.value("source", "heuristic"));
        if (left != right) return left < right;
        return a.value("createdAt", int64_t(0)) < b.value("createdAt", int64_t(0));
      });
    };
    orderRules(exact);
    orderRules(global);
    json selected = json::array();
    for (const auto& rule : exact) {
      if (selected.size() >= 2) break;
      selected.push_back(rule);
    }
    for (const auto& rule : global) {
      if (selected.size() >= 2) break;
      selected.push_back(rule);
    }
    return {{"signature", signature}, {"rules", selected}};
  }
  if (command == "thresholds") {
    const std::string prompt = input.value("prompt", "");
    const std::string preset = input.value("preset", "");
    const std::string signature = signatureOf(prompt, preset);
    std::vector<int64_t> steps;
    for (const auto& record : state["records"]) {
      if (record.value("signature", "") != signature) continue;
      if (record.contains("path") && record["path"].is_object()) steps.push_back(num(record["path"], "steps"));
    }
    if (steps.size() < 3) {
      return {{"signature", signature}, {"samples", steps.size()}, {"warnSteps", 12}, {"hardSteps", 20}, {"median", 0}, {"adaptive", false}};
    }
    std::sort(steps.begin(), steps.end());
    auto percentile = [&](double p) {
      const size_t index = static_cast<size_t>(std::ceil(p * static_cast<double>(steps.size() - 1)));
      return steps[std::min(index, steps.size() - 1)];
    };
    const int64_t median = percentile(0.5);
    const int warnSteps = std::max<int64_t>(8, std::min<int64_t>(30, static_cast<int64_t>(std::ceil(percentile(0.75) * 1.2))));
    const int hardSteps = std::max<int64_t>(warnSteps + 4, std::min<int64_t>(60, static_cast<int64_t>(std::ceil(percentile(0.9) * 1.5))));
    return {{"signature", signature}, {"samples", steps.size()}, {"warnSteps", warnSteps}, {"hardSteps", hardSteps}, {"median", median}, {"adaptive", true}};
  }
  if (command == "injection") return {{"injection", injection(state)}};
  if (command == "status") {
    int64_t tokens = 0;
    for (const auto& record : state["records"]) tokens += totalTokens(record);
    int64_t enabled = 0;
    for (const auto& rule : state["rules"]) if (rule.value("enabled", false)) enabled++;
    return {
        {"turns", state["records"].size()},
        {"sessions", aggregate(state["records"])["sessions"]},
        {"tokens", tokens},
        {"rules", state["rules"].size()},
        {"enabledRules", enabled},
        {"settings", state["settings"]},
        {"backfill", state["backfill"]},
    };
  }
  if (command == "rules") {
    std::string action = input.value("action", "list");
    if (action == "list") return {{"rules", viewRules(state)}};
    if (action == "create") {
      std::string body = trim(input.value("text", ""));
      if (body.empty()) throw std::runtime_error("规则内容不能为空");
      std::string title = trim(input.value("title", ""));
      if (title.empty()) title = charCount(body) > 24 ? utf8Slice(body, 24) + "…" : body;
      json rule = {
          {"id", randomRuleId()},
          {"title", utf8Slice(title, 120)},
          {"text", utf8Slice(body, 1200)},
          {"source", input.value("source", "manual") == "model" ? "model" : "manual"},
          {"signature", utf8Slice(input.value("signature", ""), 200)},
          {"override", input.value("override", false)},
          {"trusted", input.value("source", "manual") != "model"},
          {"enabled", false},
          {"enabledAt", nullptr},
          {"createdAt", nowMs()},
          {"updatedAt", nowMs()},
      };
      state["rules"].push_back(rule);
      save();
      return {{"rule", rule}};
    }
    std::string id = input.value("id", "");
    bool found = false;
    for (auto& rule : state["rules"]) {
      if (rule.value("id", "") != id) continue;
      found = true;
      if (action == "update") {
        if (input.contains("title") && input["title"].is_string()) rule["title"] = utf8Slice(trim(input["title"].get<std::string>()), 120);
        if (input.contains("text") && input["text"].is_string()) rule["text"] = utf8Slice(trim(input["text"].get<std::string>()), 1200);
        if (input.contains("signature") && input["signature"].is_string()) rule["signature"] = utf8Slice(input["signature"].get<std::string>(), 200);
        if (input.contains("override") && input["override"].is_boolean()) rule["override"] = input["override"];
        if (input.contains("trusted") && input["trusted"].is_boolean()) rule["trusted"] = input["trusted"];
        if (input.contains("enabled") && input["enabled"].is_boolean()) {
          bool enabled = input["enabled"].get<bool>();
          if (enabled && !rule.value("enabled", false)) rule["enabledAt"] = nowMs();
          rule["enabled"] = enabled;
        }
        rule["updatedAt"] = nowMs();
      }
      break;
    }
    if (!found) throw std::runtime_error("unknown rule");
    if (action == "delete") {
      json remaining = json::array();
      for (const auto& rule : state["rules"]) if (rule.value("id", "") != id) remaining.push_back(rule);
      state["rules"] = remaining;
    }
    save();
    return {{"rules", viewRules(state)}};
  }
  if (command == "refreshHeuristics") {
    json generated = heuristicRules(state["records"]);
    std::map<std::string, json> previous;
    for (const auto& rule : state["rules"]) if (rule.value("source", "") == "heuristic") previous[rule.value("id", "")] = rule;
    json kept = json::array();
    int64_t keptEnabled = 0;
    for (auto& rule : generated) {
      auto old = previous.find(rule.value("id", ""));
      if (old != previous.end()) {
        rule["enabled"] = old->second.value("enabled", false);
        rule["trusted"] = old->second.value("trusted", false);
        rule["createdAt"] = old->second.value("createdAt", nowMs());
        if (rule["enabled"].get<bool>()) keptEnabled++;
        previous.erase(old);
      }
      kept.push_back(rule);
    }
    json rules = json::array();
    for (const auto& rule : state["rules"]) if (rule.value("source", "") != "heuristic") rules.push_back(rule);
    for (const auto& rule : kept) rules.push_back(rule);
    state["rules"] = rules;
    save();
    return {{"created", generated.size()}, {"removed", previous.size()}, {"keptEnabled", keptEnabled}};
  }
  if (command == "feedback") {
    int64_t tokens = num(input, "tokens");
    int64_t steps = num(input, "steps");
    const std::string arm = input.value("arm", "");
    if (input.contains("ruleIds") && input["ruleIds"].is_array()) {
      for (const auto& item : input["ruleIds"]) {
        if (!item.is_string()) continue;
        const std::string id = item.get<std::string>();
        if (id.empty() || id.size() > 64) continue;
        if (!state["ruleStats"][id].is_object()) state["ruleStats"][id] = json::object();
        auto& stats = state["ruleStats"][id];
        stats["triggeredTurns"] = stats.value("triggeredTurns", int64_t(0)) + 1;
        stats["tokens"] = stats.value("tokens", int64_t(0)) + tokens;
        stats["steps"] = stats.value("steps", int64_t(0)) + steps;
        stats["lastTriggeredAt"] = nowMs();
        if (arm == "treatment" || arm == "control") {
          const std::string turnsKey = arm + "Turns";
          const std::string tokensKey = arm + "Tokens";
          stats[turnsKey] = stats.value(turnsKey, int64_t(0)) + 1;
          stats[tokensKey] = stats.value(tokensKey, int64_t(0)) + tokens;
        }
      }
    }
    save();
    return {{"ruleStats", state["ruleStats"]}};
  }
  if (command == "settings") {
    if (input.contains("autoBackfill") && input["autoBackfill"].is_boolean()) state["settings"]["autoBackfill"] = input["autoBackfill"];
    if (input.contains("triggerEnabled") && input["triggerEnabled"].is_boolean()) state["settings"]["triggerEnabled"] = input["triggerEnabled"];
    if (input.contains("experimentEnabled") && input["experimentEnabled"].is_boolean()) state["settings"]["experimentEnabled"] = input["experimentEnabled"];
    if (input.contains("hardGuardEnabled") && input["hardGuardEnabled"].is_boolean()) state["settings"]["hardGuardEnabled"] = input["hardGuardEnabled"];
    if (input.contains("hardGuardMode") && input["hardGuardMode"].is_string()) {
      const std::string mode = input["hardGuardMode"].get<std::string>();
      if (mode == "warn" || mode == "cancel") state["settings"]["hardGuardMode"] = mode;
    }
    if (input.contains("promptChars") && input["promptChars"].is_number()) {
      int value = input["promptChars"].get<int>();
      state["settings"]["promptChars"] = std::max(0, std::min(200, value));
    }
    save();
    return {{"settings", state["settings"]}};
  }
  if (command == "deleteSession") {
    std::string sessionId = input.value("sessionId", "");
    if (sessionId.empty()) throw std::runtime_error("missing sessionId");
    int64_t removed = 0;
    json records = json::array();
    for (const auto& record : state["records"]) {
      if (record.value("sessionId", "") == sessionId) removed++;
      else records.push_back(record);
    }
    state["records"] = records;
    save();
    return {{"removed", removed}};
  }
  if (command == "clearRecords") {
    state["records"] = json::array();
    json rules = json::array();
    for (const auto& rule : state["rules"]) if (rule.value("source", "") != "heuristic") rules.push_back(rule);
    state["rules"] = rules;
    save();
    return {{"ok", true}};
  }
  if (command == "export") {
    return {{"exportedAt", nowMs()}, {"records", state["records"]}, {"rules", viewRules(state)}, {"totals", aggregate(state["records"])["totals"]}};
  }
  if (command == "backfillSet") {
    for (const auto* key : {"status", "scanned", "recorded", "failed", "startedAt", "finishedAt"}) {
      if (input.contains(key)) state["backfill"][key] = input[key];
    }
    save();
    return {{"backfill", state["backfill"]}};
  }
  throw std::runtime_error("unknown command: " + command);
}

int main(int argc, char** argv) {
  std::string command;
  std::string statePath;
  for (int i = 1; i < argc; i++) {
    std::string arg = argv[i];
    if (arg == "--state" && i + 1 < argc) statePath = argv[++i];
    else command = arg;
  }
  if (command.empty() || statePath.empty()) {
    std::cout << json{{"error", "usage: cot-core <command> --state <path>"}}.dump() << std::endl;
    return 2;
  }
  std::string raw((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());
  json input = raw.empty() ? json::object() : json::parse(raw);
  input["statePath"] = statePath;
  try {
    std::cout << dispatch(command, input).dump() << std::endl;
    return 0;
  } catch (const std::exception& error) {
    std::cout << json{{"error", error.what()}}.dump() << std::endl;
    return 1;
  }
}
