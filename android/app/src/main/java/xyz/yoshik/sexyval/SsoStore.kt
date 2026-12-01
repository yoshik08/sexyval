package xyz.yoshik.sexyval

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Each account's Riot SSO cookies, encrypted with a key that never leaves the Android Keystore (CLAUDE.md rule 4,
 * docs/android-port.md B4 step 3). One file per account: a 12-byte GCM nonce, then the sealed JSON. The values never
 * reach JavaScript or the log; the app is excluded from backups, and a restored copy could not be decrypted anyway.
 */
class SsoStore(private val dir: File) {

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private fun file(id: String): File {
        require(RiotWeb.validAccountId(id)) { "bad account id" }
        return File(dir, "$id.bin")
    }

    @Synchronized
    fun save(id: String, cookies: Map<String, String>) {
        val cipher = Cipher.getInstance(TRANSFORM).apply { init(Cipher.ENCRYPT_MODE, key()) }
        val sealed = cipher.doFinal(JSONObject(cookies).toString().toByteArray(Charsets.UTF_8))
        dir.mkdirs()
        val target = file(id)
        val tmp = File(dir, "$id.${System.nanoTime()}.tmp")
        // fsync before the rename: a crash must leave the old sign-in or the new one, never an empty file.
        FileOutputStream(tmp).use { out ->
            out.write(cipher.iv)
            out.write(sealed)
            out.fd.sync()
        }
        if (!tmp.renameTo(target)) {
            tmp.delete()
            error("could not save the sign-in")
        }
    }

    /** The saved cookies, or null when there are none or they can't be read (key gone after a device reset). */
    @Synchronized
    fun load(id: String): Map<String, String>? {
        val f = file(id)
        if (!f.isFile) return null
        return try {
            val bytes = f.readBytes()
            if (bytes.size <= IV_BYTES) return null
            val cipher = Cipher.getInstance(TRANSFORM).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, IV_BYTES)) }
            val json = JSONObject(String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES), Charsets.UTF_8))
            json.keys().asSequence().associateWith { json.getString(it) }
        } catch (_: Exception) {
            null
        }
    }

    @Synchronized
    fun delete(id: String) {
        file(id).delete()
    }

    companion object {
        private const val ALIAS = "sv_sso_v1"
        private const val TRANSFORM = "AES/GCM/NoPadding"
        private const val IV_BYTES = 12
    }
}
