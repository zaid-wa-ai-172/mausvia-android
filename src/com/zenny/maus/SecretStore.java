package com.zenny.maus;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Small secret store for values the app must keep but never show in plain
 * preferences: an AES-256 key lives in the Android Keystore (hardware-backed
 * where the phone has it) and only ciphertext is written to SharedPreferences.
 */
public final class SecretStore {
  private static final String ALIAS = "maus.secrets.v1";
  private static final String PREFS = "maus-secrets";

  private SecretStore() {}

  private static SecretKey key() throws Exception {
    KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
    ks.load(null);
    if (ks.containsAlias(ALIAS)) return (SecretKey) ks.getKey(ALIAS, null);
    KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    kg.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build());
    return kg.generateKey();
  }

  public static void set(Context ctx, String name, String value) {
    try {
      SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      if (value == null || value.isEmpty()) {
        p.edit().remove(name).apply();
        return;
      }
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
      c.init(Cipher.ENCRYPT_MODE, key());
      byte[] iv = c.getIV();
      byte[] enc = c.doFinal(value.getBytes("UTF-8"));
      byte[] out = new byte[1 + iv.length + enc.length];
      out[0] = (byte) iv.length;
      System.arraycopy(iv, 0, out, 1, iv.length);
      System.arraycopy(enc, 0, out, 1 + iv.length, enc.length);
      p.edit().putString(name, Base64.encodeToString(out, Base64.NO_WRAP)).apply();
    } catch (Exception e) {
      p_remove(ctx, name);
    }
  }

  public static String get(Context ctx, String name) {
    try {
      SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      String s = p.getString(name, null);
      if (s == null) return "";
      byte[] all = Base64.decode(s, Base64.NO_WRAP);
      if (all.length < 2) return "";
      int ivLen = all[0] & 0xff;
      byte[] iv = new byte[ivLen];
      byte[] enc = new byte[all.length - 1 - ivLen];
      System.arraycopy(all, 1, iv, 0, ivLen);
      System.arraycopy(all, 1 + ivLen, enc, 0, enc.length);
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
      c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
      return new String(c.doFinal(enc), "UTF-8");
    } catch (Exception e) {
      return "";
    }
  }

  private static void p_remove(Context ctx, String name) {
    try {
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(name).apply();
    } catch (Exception ignored) {
    }
  }
}
