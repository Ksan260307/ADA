package io.github.ksan260307.ada;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** スマホの中の置き場所。合言葉と API キーは、端末の金庫（Android Keystore）の鍵で暗号にして置く */
final class Box {
  private static final String VAULT = "AndroidKeyStore", ALIAS = "ada";
  private static final int MOST = 48 * 1024 * 1024;
  private static final Object LOCK = new Object();

  private Box() { }

  static SharedPreferences prefs(Context c) { return c.getSharedPreferences("ada", Context.MODE_PRIVATE); }

  static String secret(Context c, String name) {
    String s = prefs(c).getString(name, "");
    if (s.isEmpty()) return "";
    try {
      byte[] b = Base64.decode(s, Base64.NO_WRAP);
      Cipher x = Cipher.getInstance("AES/GCM/NoPadding");
      x.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, b, 0, 12));
      return new String(x.doFinal(b, 12, b.length - 12), Pc.UTF8);
    } catch (Exception e) { return ""; }                               // 金庫の鍵がなくなった。入れ直してもらう
  }
  static boolean secret(Context c, String name, String value) {
    if (value.isEmpty()) { prefs(c).edit().remove(name).apply(); return true; }
    try {
      Cipher x = Cipher.getInstance("AES/GCM/NoPadding");
      x.init(Cipher.ENCRYPT_MODE, key());
      byte[] iv = x.getIV(), body = x.doFinal(value.getBytes(Pc.UTF8)), all = new byte[iv.length + body.length];
      System.arraycopy(iv, 0, all, 0, iv.length);
      System.arraycopy(body, 0, all, iv.length, body.length);
      prefs(c).edit().putString(name, Base64.encodeToString(all, Base64.NO_WRAP)).apply();
      return true;
    } catch (Exception e) { return false; }
  }
  private static synchronized SecretKey key() throws Exception {
    KeyStore s = KeyStore.getInstance(VAULT);
    s.load(null);
    SecretKey k = (SecretKey) s.getKey(ALIAS, null);
    if (k != null) return k;
    KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, VAULT);
    g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
    return g.generateKey();
  }

  /** ファイルがなければ、1 つ前の控え。どちらもなければ空 */
  static String read(Context c, String name) {
    synchronized (LOCK) {
      for (String n : new String[]{name, name + ".bak"}) {
        try {
          FileInputStream in = new FileInputStream(new File(c.getFilesDir(), n));
          try { String s = new String(all(in), Pc.UTF8); if (s.endsWith("}") || s.endsWith("]")) return s; } finally { in.close(); }
        } catch (IOException e) { /* 次へ */ }
      }
      return "";
    }
  }
  /** 途中で電源が切れても前の分が残るように、別のファイルに書き終えてから入れ替える */
  static boolean write(Context c, String name, String text) {
    synchronized (LOCK) {
      File to = new File(c.getFilesDir(), name), tmp = new File(c.getFilesDir(), name + ".tmp");
      try {
        FileOutputStream o = new FileOutputStream(tmp);
        try { o.write(text.getBytes(Pc.UTF8)); o.getFD().sync(); } finally { o.close(); }
      } catch (IOException e) { tmp.delete(); return false; }
      if (to.exists()) to.renameTo(new File(c.getFilesDir(), name + ".bak"));
      return tmp.renameTo(to);
    }
  }
  static byte[] all(InputStream in) throws IOException {
    ByteArrayOutputStream o = new ByteArrayOutputStream();
    byte[] b = new byte[16384];
    for (int n; (n = in.read(b)) > 0; ) { o.write(b, 0, n); if (o.size() > MOST) throw new IOException("大きすぎます"); }
    return o.toByteArray();
  }
}
