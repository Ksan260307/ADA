package io.github.ksan260307.ada;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;

/** Claude の API に直接たずねる。PC につながらないときに、本人の API キーで使う。ほかの部品を入れずに済むよう、HTTP でじかに話す */
final class Api {
  private static final String VERSION = "2026-10-21", FALLBACK = "server-side-fallback-2026-07-01";
  private static final int MOST_TOKENS = 16000;

  private Api() { }

  static final class Trouble extends Exception {
    final String code;
    Trouble(String code, String message) { super(message); this.code = code; }
  }
  /** 届いた続き。false を返すと、そこでやめる */
  interface Sink { boolean part(String text); }

  private static String model(String name) { return "sonnet".equals(name) ? "claude-sonnet-5-6" : "haiku".equals(name) ? "claude-haiku-5-5" : "claude-opus-5-6"; }

  private static JSONObject body(JSONObject ask) throws JSONException {
    String model = model(ask.optString("model"));
    JSONArray system = new JSONArray().put(new JSONObject().put("type", "text").put("text", ask.getString("system"))
        .put("cache_control", new JSONObject().put("type", "ephemeral")));   // 毎回同じ部分だけを使い回してもらう
    if (!ask.optString("now").isEmpty()) system.put(new JSONObject().put("type", "text").put("text", ask.getString("now")));
    JSONObject b = new JSONObject().put("model", model).put("max_tokens", MOST_TOKENS).put("stream", true)
        .put("output_config", new JSONObject().put("effort", "low")).put("system", system).put("messages", ask.getJSONArray("messages"));
    if (!model.contains("haiku")) b.put("fallbacks", "default");             // 安全の仕組みが誤って断ったとき、別のモデルが続ける
    return b;
  }

  static String think(String key, JSONObject ask, Sink sink) throws Trouble {
    HttpURLConnection c = null;
    try {
      byte[] sent = body(ask).toString().getBytes(Pc.UTF8);
      c = open("/v1/messages", key);
      c.setRequestProperty("anthropic-beta", FALLBACK);
      c.setRequestProperty("Content-Type", "application/json");
      c.setDoOutput(true);
      c.setFixedLengthStreamingMode(sent.length);
      c.getOutputStream().write(sent);
      if (c.getResponseCode() != 200) throw problem(c);
      BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), Pc.UTF8));
      StringBuilder all = new StringBuilder();
      boolean whole = false;
      for (String line; (line = in.readLine()) != null; ) {
        if (!line.startsWith("data:")) continue;
        JSONObject e = new JSONObject(line.substring(5));
        String type = e.optString("type");
        JSONObject d = e.optJSONObject("delta");
        if (type.equals("content_block_delta") && d != null && d.optString("type").equals("text_delta")) {
          all.append(d.optString("text"));
          if (!sink.part(d.optString("text"))) return all.toString();
        } else if (type.equals("message_delta") && d != null && d.optString("stop_reason").equals("refusal")) {
          throw new Trouble("refused", "Claude がこの内容への応答を控えました。言い方を変えてください。");
        } else if (type.equals("error")) {
          JSONObject w = e.optJSONObject("error");
          throw said(0, w == null ? "" : w.optString("type"), "");
        } else if (type.equals("message_stop")) { whole = true; break; }
      }
      if (!whole) throw new Trouble("broken", "応答が途中で切れました。再送信してください。");
      return all.toString().trim();
    } catch (SocketTimeoutException e) { throw new Trouble("timeout", "Claude の返事が時間内に届きませんでした。");
    } catch (IOException e) { throw new Trouble("offline", "通信できません。電波か Wi-Fi を確かめてください。");
    } catch (JSONException e) { throw new Trouble("broken", "Claude の返事を読み取れませんでした。");
    } finally { if (c != null) c.disconnect(); }
  }

  /** キーが使えるかを、料金のかからない問い合わせで確かめる */
  static void check(String key) throws Trouble {
    HttpURLConnection c = null;
    try {
      c = open("/v1/models?limit=1", key);
      if (c.getResponseCode() != 200) throw problem(c);
    } catch (IOException e) { throw new Trouble("offline", "通信できません。電波か Wi-Fi を確かめてください。");
    } finally { if (c != null) c.disconnect(); }
  }

  private static HttpURLConnection open(String path, String key) throws IOException {
    HttpURLConnection c = (HttpURLConnection) new URL(Target.API + path).openConnection();
    c.setConnectTimeout(10000);
    c.setReadTimeout(120000);
    c.setInstanceFollowRedirects(false);
    c.setRequestProperty("x-api-key", key);
    c.setRequestProperty("anthropic-version", VERSION);
    return c;
  }
  private static Trouble problem(HttpURLConnection c) throws IOException {
    InputStream in = c.getErrorStream();
    JSONObject w = null;
    try { w = in == null ? null : new JSONObject(new String(Box.all(in), Pc.UTF8)).optJSONObject("error"); } catch (JSONException e) { /* 番号だけで見分ける */ }
    return said(c.getResponseCode(), w == null ? "" : w.optString("type"), w == null ? "" : w.optString("message"));
  }
  private static Trouble said(int status, String type, String message) {
    if (status == 401 || type.equals("authentication_error")) return new Trouble("badkey", "API キーが使えません。設定で入れ直してください。");
    if (message.contains("credit balance")) return new Trouble("credit", "API の残高が足りません。Claude Console で確かめてください。");
    if (status == 403 || type.equals("permission_error")) return new Trouble("badkey", "この API キーでは、使う許可がありません。");
    if (status == 429 || type.equals("rate_limit_error")) return new Trouble("limit", "API の利用上限に達しました。少し待ってください。");
    if (status >= 500 || type.equals("overloaded_error") || type.equals("api_error")) return new Trouble("busy", "Claude が混み合っています。少し待ってから、もう一度ためしてください。");
    return new Trouble("error", "Claude に頼めませんでした（" + status + " " + type + "）。");
  }
}
