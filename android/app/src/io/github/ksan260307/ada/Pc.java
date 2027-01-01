package io.github.ksan260307.ada;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.Charset;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * PC で動いている A.D.A（server/app.js）とのやりとり。
 * 合言葉は送らない。合言葉から作った鍵で中身を暗号にするので、本物の PC でなければ読めず、返事も作れない。
 * Android の部品を使わないので、テストでは PC の Java でそのまま動かす。
 */
final class Pc {
  static final Charset UTF8 = Charset.forName("UTF-8");
  private static final Pattern PLACE = Pattern.compile("(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3}):(\\d{2,5})");
  private static final int CONNECT = 2500, WAIT = 190000;

  private Pc() { }

  /** 返事が 1 行届くたびに呼ばれる。false を返すと、そこでやめる */
  interface Sink { boolean line(String json); }
  /** away（つながらない）、key（合言葉が変わった）、broken（途中で切れた） */
  static final class Trouble extends Exception {
    final String kind;
    Trouble(String kind) { super(kind); this.kind = kind; }
  }

  /** 家の中か Tailscale の番地だけを通す。ほかは空にする */
  static String clean(String place) {
    Matcher m = PLACE.matcher(place == null ? "" : place.trim());
    if (!m.matches()) return "";
    int[] n = new int[5];
    for (int i = 0; i < 5; i++) n[i] = Integer.parseInt(m.group(i + 1));
    boolean home = n[0] == 10 || n[0] == 172 && n[1] >= 16 && n[1] < 32 || n[0] == 192 && n[1] == 168, tail = n[0] == 100 && n[1] >= 64 && n[1] < 128;
    if (n[1] > 255 || n[2] > 255 || n[3] > 255 || n[4] > 65535 || !home && !tail) return "";
    return n[0] + "." + n[1] + "." + n[2] + "." + n[3] + ":" + n[4];
  }
  static List<String> places(String s) {
    List<String> r = new ArrayList<String>();
    for (String p : (s == null ? "" : s).split(",")) { String c = clean(p); if (!c.isEmpty() && !r.contains(c) && r.size() < 6) r.add(c); }
    return r;
  }

  /** 知っている番地を順にためす。通じた番地を返す */
  static String ask(List<String> places, String word, String body, Sink sink) throws Trouble {
    String kind = "away";
    for (String place : places) {
      String turn;
      try { turn = hello(place); } catch (IOException notHere) { continue; }      // 寝ているか、外にいる。次の番地へ
      if (turn.isEmpty()) continue;
      try { if (talk(place, turn, word, body, sink)) return place; kind = "key"; } catch (IOException e) { throw new Trouble("broken"); }
    }
    throw new Trouble(kind);
  }
  private static String hello(String place) throws IOException {
    HttpURLConnection c = open("http://" + place + "/api/hello", CONNECT);
    try {
      if (c.getResponseCode() != 200) return "";
      InputStream in = c.getInputStream();
      ByteArrayOutputStream o = new ByteArrayOutputStream();
      byte[] b = new byte[1024];
      for (int n; (n = in.read(b)) > 0 && o.size() < 4096; ) o.write(b, 0, n);
      Matcher m = Pattern.compile("\"app\":\"ada\",\"turn\":\"([0-9a-f]{32})\"").matcher(new String(o.toByteArray(), UTF8));
      return m.find() ? m.group(1) : "";
    } finally { c.disconnect(); }
  }
  /** 合言葉が合わなければ false。最後の行まで届かなければ例外 */
  private static boolean talk(String place, String turn, String word, String body, Sink sink) throws IOException {
    HttpURLConnection c = open("http://" + place + "/api/app", WAIT);
    try {
      byte[] sent = wrap(key(word, "app"), turn + "/ask", body).getBytes(UTF8), back = key(word, "pc");
      c.setDoOutput(true);
      c.setFixedLengthStreamingMode(sent.length);
      c.setRequestProperty("Content-Type", "text/plain");
      c.setRequestProperty("X-Ada-Turn", turn);
      c.getOutputStream().write(sent);
      int status = c.getResponseCode();
      if (status == 401) return false;
      if (status != 200) throw new IOException("status " + status);
      BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), UTF8));
      int n = 0;
      for (String line; (line = in.readLine()) != null; n++) {
        String text = unwrap(back, turn + "/" + n, line);
        if (text == null) { if (n == 0) return false; throw new IOException("書きかえられています"); }
        if (!sink.line(text) || text.startsWith("{\"end\"") || text.startsWith("{\"error\"")) return true;
      }
      throw new IOException("途中で切れました");
    } finally { c.disconnect(); }
  }
  private static HttpURLConnection open(String url, int wait) throws IOException {
    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection(Proxy.NO_PROXY);
    c.setConnectTimeout(CONNECT);
    c.setReadTimeout(wait);
    c.setInstanceFollowRedirects(false);
    c.setUseCaches(false);
    c.setRequestProperty("Connection", "close");                        // 前のつながりを使い回すと、同じ頼みが 2 度届くことがある
    return c;
  }

  // ───────── 暗号（server/seal.js と同じ形） ─────────
  static byte[] key(String word, String way) {
    try {
      Mac m = Mac.getInstance("HmacSHA256");
      m.init(new SecretKeySpec(word.getBytes(UTF8), "HmacSHA256"));
      return m.doFinal(("ada/" + way).getBytes(UTF8));
    } catch (GeneralSecurityException e) { throw new IllegalStateException(e); }
  }
  static String wrap(byte[] key, String mark, String text) {
    try {
      byte[] iv = new byte[12];
      new SecureRandom().nextBytes(iv);
      Cipher x = Cipher.getInstance("AES/GCM/NoPadding");
      x.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
      x.updateAAD(mark.getBytes(UTF8));
      byte[] body = x.doFinal(text.getBytes(UTF8)), all = new byte[12 + body.length];
      System.arraycopy(iv, 0, all, 0, 12);
      System.arraycopy(body, 0, all, 12, body.length);
      return java.util.Base64.getEncoder().encodeToString(all);
    } catch (GeneralSecurityException e) { throw new IllegalStateException(e); }
  }
  /** 鍵か順番が違う、または書きかえられていれば null */
  static String unwrap(byte[] key, String mark, String sealed) {
    try {
      byte[] b = java.util.Base64.getDecoder().decode(sealed);
      Cipher x = Cipher.getInstance("AES/GCM/NoPadding");
      x.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, b, 0, 12));
      x.updateAAD(mark.getBytes(UTF8));
      return new String(x.doFinal(b, 12, b.length - 12), UTF8);
    } catch (GeneralSecurityException e) { return null; } catch (IllegalArgumentException e) { return null; }
  }
}
