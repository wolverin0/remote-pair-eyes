package com.example.metatest.crypto

import android.util.Base64
import java.security.*
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * E2E Encryption utilities using ECDH key exchange and AES-256-GCM
 * Compatible with the dashboard's Web Crypto API implementation
 */
object E2EEncryption {
    private const val EC_ALGORITHM = "EC"
    private const val EC_CURVE = "secp256r1" // P-256, same as Web Crypto
    private const val KEY_AGREEMENT_ALGORITHM = "ECDH"
    private const val CIPHER_ALGORITHM = "AES/GCM/NoPadding"
    private const val AES_KEY_SIZE = 256
    private const val GCM_IV_LENGTH = 12
    private const val GCM_TAG_LENGTH = 128

    /**
     * Generate an ECDH key pair
     */
    fun generateKeyPair(): KeyPair {
        val keyPairGenerator = KeyPairGenerator.getInstance(EC_ALGORITHM)
        keyPairGenerator.initialize(ECGenParameterSpec(EC_CURVE))
        return keyPairGenerator.generateKeyPair()
    }

    /**
     * Export public key to Base64 (SPKI format for Web Crypto compatibility)
     */
    fun exportPublicKey(publicKey: PublicKey): String {
        return Base64.encodeToString(publicKey.encoded, Base64.NO_WRAP)
    }

    /**
     * Import public key from Base64 (SPKI format)
     */
    fun importPublicKey(base64Key: String): PublicKey {
        val keyBytes = Base64.decode(base64Key, Base64.NO_WRAP)
        val keySpec = X509EncodedKeySpec(keyBytes)
        val keyFactory = KeyFactory.getInstance(EC_ALGORITHM)
        return keyFactory.generatePublic(keySpec)
    }

    /**
     * Derive a shared AES key from ECDH key exchange
     */
    fun deriveSharedKey(privateKey: PrivateKey, peerPublicKey: PublicKey): SecretKey {
        val keyAgreement = KeyAgreement.getInstance(KEY_AGREEMENT_ALGORITHM)
        keyAgreement.init(privateKey)
        keyAgreement.doPhase(peerPublicKey, true)

        // Get the shared secret
        val sharedSecret = keyAgreement.generateSecret()

        // Derive AES key using SHA-256 hash of shared secret
        // This matches what Web Crypto API does internally for ECDH -> AES-GCM derivation
        val digest = MessageDigest.getInstance("SHA-256")
        val keyBytes = digest.digest(sharedSecret)

        return SecretKeySpec(keyBytes, "AES")
    }

    /**
     * Encrypt data with AES-256-GCM
     * Returns encrypted data and IV as Base64 strings
     */
    fun encrypt(data: ByteArray, key: SecretKey): EncryptedData {
        val cipher = Cipher.getInstance(CIPHER_ALGORITHM)

        // Generate random IV
        val iv = ByteArray(GCM_IV_LENGTH)
        SecureRandom().nextBytes(iv)

        val parameterSpec = GCMParameterSpec(GCM_TAG_LENGTH, iv)
        cipher.init(Cipher.ENCRYPT_MODE, key, parameterSpec)

        val ciphertext = cipher.doFinal(data)

        return EncryptedData(
            data = Base64.encodeToString(ciphertext, Base64.NO_WRAP),
            iv = Base64.encodeToString(iv, Base64.NO_WRAP)
        )
    }

    /**
     * Decrypt data with AES-256-GCM
     */
    fun decrypt(encryptedData: String, ivBase64: String, key: SecretKey): ByteArray {
        val cipher = Cipher.getInstance(CIPHER_ALGORITHM)

        val ciphertext = Base64.decode(encryptedData, Base64.NO_WRAP)
        val iv = Base64.decode(ivBase64, Base64.NO_WRAP)

        val parameterSpec = GCMParameterSpec(GCM_TAG_LENGTH, iv)
        cipher.init(Cipher.DECRYPT_MODE, key, parameterSpec)

        return cipher.doFinal(ciphertext)
    }
}

/**
 * Container for encrypted data
 */
data class EncryptedData(
    val data: String,  // Base64 encoded ciphertext
    val iv: String     // Base64 encoded IV
)

/**
 * Manager for handling encryption state within a room session
 */
class EncryptionManager {
    private var keyPair: KeyPair? = null
    private val sharedKeys = mutableMapOf<String, SecretKey>()

    var publicKeyBase64: String? = null
        private set

    var isInitialized: Boolean = false
        private set

    /**
     * Initialize encryption - generate key pair
     */
    fun initialize(): String {
        keyPair = E2EEncryption.generateKeyPair()
        publicKeyBase64 = E2EEncryption.exportPublicKey(keyPair!!.public)
        isInitialized = true
        return publicKeyBase64!!
    }

    /**
     * Add a peer's public key and derive shared key
     */
    fun addPeerPublicKey(participantId: String, publicKeyBase64: String) {
        val privateKey = keyPair?.private ?: return

        try {
            val peerPublicKey = E2EEncryption.importPublicKey(publicKeyBase64)
            val sharedKey = E2EEncryption.deriveSharedKey(privateKey, peerPublicKey)
            sharedKeys[participantId] = sharedKey
        } catch (e: Exception) {
            android.util.Log.e("EncryptionManager", "Failed to derive shared key with $participantId", e)
        }
    }

    /**
     * Remove a peer's shared key
     */
    fun removePeer(participantId: String) {
        sharedKeys.remove(participantId)
    }

    /**
     * Encrypt data for a specific peer
     */
    fun encryptFor(participantId: String, data: ByteArray): EncryptedData? {
        val sharedKey = sharedKeys[participantId] ?: return null
        return E2EEncryption.encrypt(data, sharedKey)
    }

    /**
     * Encrypt data for all peers (returns first successful encryption)
     * For video frames, we encrypt with the first available shared key
     * since all participants should have the same key derived from wearer's public key
     */
    fun encryptForAny(data: ByteArray): EncryptedData? {
        val sharedKey = sharedKeys.values.firstOrNull() ?: return null
        return E2EEncryption.encrypt(data, sharedKey)
    }

    /**
     * Check if we have any shared keys (can encrypt)
     */
    fun canEncrypt(): Boolean = sharedKeys.isNotEmpty()

    /**
     * Decrypt data from a peer
     */
    fun decryptFrom(participantId: String, encryptedData: String, iv: String): ByteArray? {
        val sharedKey = sharedKeys[participantId] ?: return null
        return try {
            E2EEncryption.decrypt(encryptedData, iv, sharedKey)
        } catch (e: Exception) {
            android.util.Log.e("EncryptionManager", "Failed to decrypt from $participantId", e)
            null
        }
    }

    /**
     * Cleanup all keys
     */
    fun cleanup() {
        keyPair = null
        publicKeyBase64 = null
        sharedKeys.clear()
        isInitialized = false
    }
}
