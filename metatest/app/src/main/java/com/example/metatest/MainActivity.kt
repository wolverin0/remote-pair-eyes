package com.example.metatest

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.view.WindowManager
import android.widget.Toast
import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.YuvImage
import android.media.AudioManager
import android.media.MediaRecorder
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.example.metatest.ui.theme.MetaTestTheme
import com.meta.wearable.dat.camera.StreamSession
import com.meta.wearable.dat.camera.startStreamSession
import com.meta.wearable.dat.camera.types.PhotoData
import com.meta.wearable.dat.camera.types.StreamConfiguration
import com.meta.wearable.dat.camera.types.StreamSessionState
import com.meta.wearable.dat.camera.types.VideoFrame
import com.meta.wearable.dat.camera.types.VideoQuality
import com.meta.wearable.dat.core.Wearables
import com.meta.wearable.dat.core.selectors.AutoDeviceSelector
import com.meta.wearable.dat.core.types.Permission
import com.meta.wearable.dat.core.types.PermissionStatus
import com.meta.wearable.dat.core.types.RegistrationState
import io.ktor.client.*
import io.ktor.client.plugins.websocket.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.websocket.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import org.webrtc.*
import org.webrtc.audio.JavaAudioDeviceModule
import com.example.metatest.crypto.EncryptionManager
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.Locale

class MainActivity : ComponentActivity(), TextToSpeech.OnInitListener {

    companion object {
        private const val TAG = "RemotePairEyes"
        private const val BACKEND_HOST = "192.168.100.155"  // Update to your backend IP
        private const val BACKEND_PORT = 8000
        private const val WS_PATH = "/ws"
    }

    // Room state
    private val roomId = mutableStateOf<String?>(null)
    private val roomCode = mutableStateOf<String?>(null)
    private val participantId = mutableStateOf<String?>(null)
    private var messageCounter = 0

    // TTS
    private lateinit var tts: TextToSpeech

    // Audio Manager for speaker routing
    private lateinit var audioManager: AudioManager

    // WebSocket
    private val httpClient = HttpClient { install(WebSockets) }
    private var webSocketSession: DefaultWebSocketSession? = null

    // Audio Recording
    private var mediaRecorder: MediaRecorder? = null
    private var audioOutputFile: File? = null

    // Stream Session
    private var streamSession: StreamSession? = null
    private var isCameraStreamStarted = false  // Guard against multiple startCameraStream calls

    // Permission handling
    private var permissionContinuation: CancellableContinuation<PermissionStatus>? = null
    private val permissionMutex = Mutex()

    // UI State
    private val connectionStatus = mutableStateOf("Not Registered")
    private val sessionStatus = mutableStateOf("No Session")
    private val isStreaming = mutableStateOf(false)
    private val frameCount = mutableStateOf(0)
    private val currentFrameBitmap = mutableStateOf<android.graphics.Bitmap?>(null)

    // WebRTC Voice Chat
    private var audioDeviceModule: JavaAudioDeviceModule? = null
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var localAudioTrack: AudioTrack? = null
    private val peerConnections = mutableMapOf<String, PeerConnection>()
    private val isInCall = mutableStateOf(false)
    private val isMuted = mutableStateOf(false)
    private val remotePeers = mutableStateOf<List<String>>(emptyList())
    // Track experts in the room for initiating calls
    private val expertsInRoom = mutableStateOf<Map<String, String>>(emptyMap()) // participantId -> displayName

    // E2E Encryption
    private val encryptionManager = EncryptionManager()
    private val isEncryptionEnabled = mutableStateOf(false)

    // Annotations overlay
    private val annotations = mutableStateOf<List<AnnotationData>>(emptyList())

    // Permission contract for Meta Wearables SDK
    private val wearablesPermissionLauncher = registerForActivityResult(
        Wearables.RequestPermissionContract()
    ) { result ->
        Log.i(TAG, "Permission result received: $result")
        permissionContinuation?.resume(result) { /* onCancellation - do nothing */ }
        permissionContinuation = null
    }

    // Android permissions launcher
    private val androidPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        permissions.entries.forEach {
            Log.d(TAG, "Permission ${it.key}: ${it.value}")
        }
        // If RECORD_AUDIO was just granted and we have a factory but no audio track, create it now
        val audioGranted = permissions[Manifest.permission.RECORD_AUDIO] == true
        if (audioGranted && peerConnectionFactory != null && localAudioTrack == null) {
            Log.i(TAG, "RECORD_AUDIO permission granted - creating local audio track now")
            createLocalAudioTrack()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Keep screen on while app is active (for streaming)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        tts = TextToSpeech(this, this)
        audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        requestAndroidPermissions()

        // Observe registration state
        lifecycleScope.launch {
            Wearables.registrationState.collectLatest { state ->
                when (state) {
                    is RegistrationState.Registered -> {
                        connectionStatus.value = "Registered"
                        Log.i(TAG, "Device registered with Meta AI")
                    }
                    is RegistrationState.Unavailable -> {
                        connectionStatus.value = "Not Registered"
                        Log.i(TAG, "Device not registered")
                    }
                    is RegistrationState.Registering -> {
                        connectionStatus.value = "Registering..."
                    }
                    is RegistrationState.Unregistering -> {
                        connectionStatus.value = "Unregistering..."
                    }
                    is RegistrationState.Available -> {
                        connectionStatus.value = "Available"
                    }
                }
            }
        }

        // Observe available devices and their metadata
        lifecycleScope.launch {
            Wearables.devices.collectLatest { devices ->
                val deviceList = devices.toList()
                Log.i(TAG, "Device list updated: ${deviceList.size} device(s)")

                var availableCount = 0
                deviceList.forEach { deviceId ->
                    // Get metadata for each device
                    val metadataFlow = Wearables.devicesMetadata[deviceId]
                    val metadata = metadataFlow?.value
                    if (metadata != null) {
                        Log.i(TAG, "Device: id=${deviceId.identifier}, name=${metadata.name}, available=${metadata.available}, type=${metadata.deviceType}")
                        if (metadata.available) availableCount++
                    } else {
                        Log.i(TAG, "Device: id=${deviceId.identifier}, metadata=null")
                    }
                }

                if (deviceList.isNotEmpty()) {
                    connectionStatus.value = "Devices: ${deviceList.size} ($availableCount available)"
                } else {
                    connectionStatus.value = "No devices found"
                }
            }
        }

        setContent {
            MetaTestTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background
                ) {
                    MainScreen(
                        connectionStatus = connectionStatus.value,
                        sessionStatus = sessionStatus.value,
                        roomCode = roomCode.value,
                        isStreaming = isStreaming.value,
                        currentFrame = currentFrameBitmap.value,
                        isInCall = isInCall.value,
                        isMuted = isMuted.value,
                        isEncrypted = isEncryptionEnabled.value,
                        annotations = annotations.value,
                        expertsInRoom = expertsInRoom.value,
                        onRegister = { startRegistration() },
                        onStartStream = { startStreaming() },
                        onStopStream = { stopStreaming() },
                        onCapturePhoto = { capturePhoto() },
                        onRecordAudio = { recording ->
                            if (recording) startAudioRecording() else stopAudioRecordingAndSend()
                        },
                        onToggleMute = { toggleMute() },
                        onEndCall = { endVoiceCall() },
                        onStartCall = { expertId, expertName -> startVoiceCall(expertId, expertName) },
                        onShareRoom = { shareRoomCode() },
                        onCopyCode = { copyRoomCodeToClipboard() }
                    )
                }
            }
        }
    }

    private fun startRegistration() {
        Wearables.startRegistration(this)
    }

    private fun startStreaming() {
        // If there's an existing session, close it first
        streamSession?.let {
            Log.i(TAG, "Closing existing stream session before starting new one")
            it.close()
            streamSession = null
        }

        Log.i(TAG, "startStreaming() called")
        lifecycleScope.launch {
            // First ensure camera permission
            Log.i(TAG, "Checking camera permission...")
            val permStatus = ensureCameraPermission()
            Log.i(TAG, "Permission check complete: $permStatus")

            if (permStatus != PermissionStatus.Granted) {
                Log.e(TAG, "Camera permission not granted: $permStatus")
                sessionStatus.value = "Permission: $permStatus"
                return@launch
            }

            // Connect to backend and create room
            Log.i(TAG, "Permission granted, connecting to backend...")
            sessionStatus.value = "Connecting..."
            connectToBackend()
        }
    }

    private suspend fun ensureCameraPermission(): PermissionStatus {
        return permissionMutex.withLock {
            val current = Wearables.checkPermissionStatus(Permission.CAMERA)
            Log.i(TAG, "Current camera permission status: $current")
            if (current == PermissionStatus.Granted) {
                Log.i(TAG, "Permission already granted, proceeding")
                return@withLock current
            }

            Log.i(TAG, "Launching permission request...")
            val result = suspendCancellableCoroutine { cont ->
                permissionContinuation = cont
                cont.invokeOnCancellation { permissionContinuation = null }
                wearablesPermissionLauncher.launch(Permission.CAMERA)
            }
            Log.i(TAG, "Permission request returned: $result")
            result
        }
    }

    private fun connectToBackend() {
        lifecycleScope.launch(Dispatchers.IO) {
            try {
                httpClient.webSocket(
                    method = HttpMethod.Get,
                    host = BACKEND_HOST,
                    port = BACKEND_PORT,
                    path = WS_PATH
                ) {
                    webSocketSession = this
                    Log.d(TAG, "WebSocket connected to $BACKEND_HOST:$BACKEND_PORT$WS_PATH")
                    withContext(Dispatchers.Main) {
                        sessionStatus.value = "WS Connected"
                    }

                    // Create a room as the wearer
                    createRoom()

                    // Handle incoming messages
                    for (frame in incoming) {
                        if (frame is Frame.Text) {
                            handleBackendMessage(frame.readText())
                        }
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "WebSocket error", e)
                withContext(Dispatchers.Main) {
                    sessionStatus.value = "WS Error: ${e.message?.take(30)}"
                }
            } finally {
                withContext(Dispatchers.Main) {
                    roomId.value = null
                    roomCode.value = null
                    participantId.value = null
                }
            }
        }
    }

    private suspend fun createRoom() {
        val msg = JSONObject().apply {
            put("type", "create_room")
            put("timestamp", System.currentTimeMillis())
            put("messageId", java.util.UUID.randomUUID().toString())
            put("name", "Glasses Session ${System.currentTimeMillis() % 10000}")
        }
        webSocketSession?.send(msg.toString())
        Log.d(TAG, "Room creation requested")
    }

    private suspend fun joinRoomAsWearer(rId: String, code: String) {
        // Initialize encryption and get public key
        val publicKey = encryptionManager.initialize()
        Log.d(TAG, "Encryption initialized, public key: ${publicKey.take(20)}...")

        val msg = JSONObject().apply {
            put("type", "join_room")
            put("timestamp", System.currentTimeMillis())
            put("messageId", java.util.UUID.randomUUID().toString())
            put("roomId", rId)
            put("accessCode", code)
            put("displayName", "Glasses Wearer")
            put("role", "wearer")
            put("publicKey", publicKey) // Include public key for E2E encryption
        }
        webSocketSession?.send(msg.toString())
        Log.d(TAG, "Joining room $rId as wearer with encryption")
    }

    private fun handleBackendMessage(text: String) {
        try {
            val json = JSONObject(text)
            val msgType = json.getString("type")
            Log.d(TAG, "Received message type: $msgType")

            when (msgType) {
                "room_created" -> {
                    val rId = json.getString("roomId")
                    val code = json.getString("accessCode")
                    Log.i(TAG, "Room created: $rId, code: $code")
                    lifecycleScope.launch(Dispatchers.Main) {
                        roomId.value = rId
                        roomCode.value = code
                        sessionStatus.value = "Room: $code"
                    }
                    // Auto-join the room as wearer
                    lifecycleScope.launch(Dispatchers.IO) {
                        joinRoomAsWearer(rId, code)
                    }
                }
                "room_joined" -> {
                    val pId = json.getString("participantId")
                    Log.i(TAG, "Joined room as participant: $pId")

                    // Process public keys from existing participants
                    val publicKeys = json.optJSONObject("publicKeys")
                    if (publicKeys != null) {
                        val keys = publicKeys.keys()
                        while (keys.hasNext()) {
                            val participantId = keys.next()
                            val publicKey = publicKeys.getString(participantId)
                            encryptionManager.addPeerPublicKey(participantId, publicKey)
                            Log.d(TAG, "Added public key for participant $participantId")
                        }
                        // Encryption disabled - Web Crypto API incompatible with Android crypto
                        // if (encryptionManager.canEncrypt()) {
                        //     isEncryptionEnabled.value = true
                        //     Log.i(TAG, "E2E encryption enabled")
                        // }
                    }

                    lifecycleScope.launch(Dispatchers.Main) {
                        participantId.value = pId
                        sessionStatus.value = "Room: ${roomCode.value} (joined)"
                        speakInstruction("Room ready. Share code ${roomCode.value}")
                    }
                    // Start camera streaming now that we're in the room
                    // Note: Meta recommends a 2-second delay after permission to avoid video freeze
                    lifecycleScope.launch(Dispatchers.Main) {
                        Log.i(TAG, "Room ready, waiting 2 seconds before starting camera stream...")
                        delay(2000)
                        startCameraStream()
                    }
                }
                "participant_update" -> {
                    val event = json.getString("event")
                    val participant = json.getJSONObject("participant")
                    val participantIdUpdate = participant.getString("id")
                    val name = participant.getString("displayName")
                    val role = participant.getString("role")
                    Log.i(TAG, "Participant $event: $name ($role)")

                    if (event == "joined") {
                        // Add public key for new participant if available
                        val newPublicKey = if (json.has("publicKey")) json.optString("publicKey") else null
                        if (!newPublicKey.isNullOrEmpty()) {
                            encryptionManager.addPeerPublicKey(participantIdUpdate, newPublicKey)
                            Log.d(TAG, "Added public key for new participant $participantIdUpdate")
                            // Encryption disabled - Web Crypto API incompatible with Android crypto
                            // if (encryptionManager.canEncrypt() && !isEncryptionEnabled.value) {
                            //     isEncryptionEnabled.value = true
                            //     Log.i(TAG, "E2E encryption now enabled")
                            // }
                        }
                        if (role == "expert") {
                            expertsInRoom.value = expertsInRoom.value + (participantIdUpdate to name)
                            speakInstruction("$name joined as expert")
                            Log.d(TAG, "Added expert to room: $name ($participantIdUpdate)")
                        }
                    } else if (event == "left") {
                        encryptionManager.removePeer(participantIdUpdate)
                        expertsInRoom.value = expertsInRoom.value - participantIdUpdate
                        Log.d(TAG, "Removed peer $participantIdUpdate")
                    }
                }
                "annotation_broadcast" -> {
                    val senderName = json.getString("senderName")
                    Log.i(TAG, "Annotation from $senderName")

                    // Parse annotation data
                    try {
                        val annotationJson = json.getJSONObject("annotation")
                        val id = annotationJson.getString("id")
                        val tool = annotationJson.getString("tool")
                        val pointsArray = annotationJson.getJSONArray("points")
                        val colorHex = annotationJson.getString("color")
                        val strokeWidth = annotationJson.getDouble("strokeWidth").toFloat()
                        val createdAt = annotationJson.getLong("createdAt")
                        // Duration: -1 means permanent (no auto-removal), positive means auto-remove after delay
                        val hasDuration = annotationJson.has("duration") && !annotationJson.isNull("duration")
                        val duration = if (hasDuration) annotationJson.optLong("duration", -1L) else -1L

                        // Parse points
                        val points = mutableListOf<PointF>()
                        for (i in 0 until pointsArray.length()) {
                            val point = pointsArray.getJSONObject(i)
                            points.add(PointF(point.getDouble("x").toFloat(), point.getDouble("y").toFloat()))
                        }

                        // Parse hex color to Android color
                        val color = android.graphics.Color.parseColor(colorHex).toLong()

                        val annotation = AnnotationData(id, tool, points, color, strokeWidth, createdAt, duration)

                        // Add to state on main thread
                        lifecycleScope.launch(Dispatchers.Main) {
                            annotations.value = annotations.value + annotation
                            Log.d(TAG, "Added annotation: $tool with ${points.size} points, duration: $duration")

                            // Only schedule removal if duration is positive (not permanent)
                            if (duration > 0) {
                                delay(duration)
                                annotations.value = annotations.value.filter { it.id != id }
                                Log.d(TAG, "Auto-removed annotation: $id after ${duration}ms")
                            } else {
                                Log.d(TAG, "Permanent annotation: $id (no auto-removal)")
                            }
                        }
                    } catch (e: Exception) {
                        Log.e(TAG, "Failed to parse annotation", e)
                    }
                }
                "clear_annotations_broadcast" -> {
                    val senderName = json.getString("senderName")
                    Log.i(TAG, "Clear annotations from $senderName")
                    // Clear all annotations on main thread
                    lifecycleScope.launch(Dispatchers.Main) {
                        annotations.value = emptyList()
                        Log.d(TAG, "All annotations cleared")
                    }
                }
                "error" -> {
                    val errorMsg = json.getString("message")
                    Log.e(TAG, "Server error: $errorMsg")
                    lifecycleScope.launch(Dispatchers.Main) {
                        sessionStatus.value = "Error: $errorMsg"
                    }
                }
                "webrtc_signal" -> {
                    val senderId = json.getString("senderId")
                    val signalType = json.getString("signalType")
                    val payload = json.getJSONObject("payload")
                    Log.d(TAG, "WebRTC signal: $signalType from $senderId")
                    when (signalType) {
                        "offer" -> {
                            val sdp = payload.getString("sdp")
                            handleWebRTCOffer(senderId, "Expert", sdp)
                        }
                        "answer" -> {
                            val sdp = payload.getString("sdp")
                            handleWebRTCAnswer(senderId, sdp)
                        }
                        "ice-candidate" -> {
                            handleWebRTCIceCandidate(senderId, payload)
                        }
                    }
                }
                "instruction" -> speakInstruction(json.getString("text"))
                "take_snapshot" -> capturePhoto()
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error parsing message: $text", e)
        }
    }

    private fun startCameraStream() {
        // Guard against multiple calls
        if (isCameraStreamStarted) {
            Log.w(TAG, "startCameraStream() already called, skipping duplicate")
            return
        }
        isCameraStreamStarted = true

        Log.i(TAG, "Creating StreamSession...")
        val session = Wearables.startStreamSession(
            context = this@MainActivity,
            deviceSelector = AutoDeviceSelector(),
            streamConfiguration = StreamConfiguration(
                videoQuality = VideoQuality.MEDIUM,
                frameRate = 24
            )
        )
        streamSession = session
        Log.i(TAG, "StreamSession created: $session")

        // Collect video frames
        lifecycleScope.launch {
            Log.i(TAG, "Starting to collect video frames...")
            try {
                session.videoStream.collectLatest { frame ->
                    processAndSendFrame(frame)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Error collecting video frames", e)
                withContext(Dispatchers.Main) {
                    sessionStatus.value = "Frame error: ${e.message}"
                }
            }
            Log.i(TAG, "Video frame collection ended")
        }

        // Monitor session state
        lifecycleScope.launch {
            Log.i(TAG, "Starting to monitor session state...")
            session.state.collectLatest { state ->
                Log.i(TAG, "Stream state changed: $state")
                withContext(Dispatchers.Main) {
                    when (state) {
                        StreamSessionState.STREAMING -> {
                            isStreaming.value = true
                            sessionStatus.value = "STREAMING!"
                            speakInstruction("Stream started")
                        }
                        StreamSessionState.STARTED -> {
                            sessionStatus.value = "STARTED - waiting for frames"
                        }
                        StreamSessionState.STARTING -> {
                            sessionStatus.value = "STARTING..."
                        }
                        StreamSessionState.STOPPING -> {
                            sessionStatus.value = "STOPPING..."
                        }
                        StreamSessionState.STOPPED -> {
                            isStreaming.value = false
                            sessionStatus.value = "STOPPED"
                        }
                        StreamSessionState.CLOSED -> {
                            isStreaming.value = false
                            sessionStatus.value = "CLOSED"
                            streamSession = null
                            isCameraStreamStarted = false  // Allow retry
                        }
                        else -> {
                            Log.w(TAG, "Unknown stream state: $state")
                            sessionStatus.value = "Unknown state: $state"
                        }
                    }
                }
            }
        }

        // Timeout check - if stuck in STARTING for 15 seconds
        lifecycleScope.launch {
            delay(15000)
            if (session.state.value == StreamSessionState.STARTING) {
                Log.w(TAG, "Stream stuck in STARTING for 15 seconds! Current state: ${session.state.value}")
                Log.w(TAG, "This may indicate: glasses disconnected, camera in use by another app, or thermal throttling")
                withContext(Dispatchers.Main) {
                    sessionStatus.value = "Timeout - check glasses connection. Try STOP then START again."
                    speakInstruction("Stream timeout. Please stop and try again.")
                }
            }
        }

        Log.i(TAG, "Camera stream setup complete")
    }

    private fun processAndSendFrame(frame: VideoFrame) {
        // Increment frame counter
        val count = frameCount.value + 1
        frameCount.value = count

        // Log every 48 frames (about every 2 seconds at 24fps)
        if (count % 48 == 0) {
            Log.i(TAG, "Received frame #$count: ${frame.width}x${frame.height}")
        }

        // Get raw bytes from buffer (matching Meta's sample approach)
        val buffer = frame.buffer
        val dataSize = buffer.remaining()
        val i420Data = ByteArray(dataSize)
        val originalPosition = buffer.position()
        buffer.get(i420Data)
        buffer.position(originalPosition)

        // Convert I420 to NV21 then to JPEG (matching Meta's sample)
        val nv21 = convertI420toNV21(i420Data, frame.width, frame.height)
        val image = YuvImage(nv21, ImageFormat.NV21, frame.width, frame.height, null)
        val jpegBytes = ByteArrayOutputStream().use { stream ->
            image.compressToJpeg(Rect(0, 0, frame.width, frame.height), 50, stream)
            stream.toByteArray()
        }

        // Decode to bitmap for display
        val bitmap = android.graphics.BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.size)
        currentFrameBitmap.value = bitmap
        sessionStatus.value = "Streaming: $count frames"

        // Send to backend if connected and in a room
        val currentRoomId = roomId.value
        webSocketSession?.let { ws ->
            if (currentRoomId != null) {
                lifecycleScope.launch(Dispatchers.IO) {
                    try {
                        val jsonMessage = JSONObject().apply {
                            put("type", "video_frame")
                            put("timestamp", System.currentTimeMillis())
                            put("messageId", java.util.UUID.randomUUID().toString())
                            put("roomId", currentRoomId)
                            put("frameNumber", count)
                            put("width", frame.width)
                            put("height", frame.height)

                            // Encrypt frame if encryption is enabled
                            if (isEncryptionEnabled.value && encryptionManager.canEncrypt()) {
                                val encryptedData = encryptionManager.encryptForAny(jpegBytes)
                                if (encryptedData != null) {
                                    put("frame", encryptedData.data)
                                    put("iv", encryptedData.iv)
                                    put("encrypted", true)
                                } else {
                                    // Fallback to unencrypted if encryption fails
                                    val base64Image = Base64.encodeToString(jpegBytes, Base64.NO_WRAP)
                                    put("frame", base64Image)
                                    put("encrypted", false)
                                }
                            } else {
                                // Unencrypted frame
                                val base64Image = Base64.encodeToString(jpegBytes, Base64.NO_WRAP)
                                put("frame", base64Image)
                                put("encrypted", false)
                            }
                        }
                        ws.send(jsonMessage.toString())
                    } catch (e: Exception) {
                        Log.e(TAG, "Error sending frame", e)
                    }
                }
            }
        }
    }

    private fun yuvToJpeg(frame: VideoFrame): ByteArray {
        val width = frame.width
        val height = frame.height

        // Get raw bytes from buffer (preserving position)
        val buffer = frame.buffer
        val dataSize = buffer.remaining()
        val i420Data = ByteArray(dataSize)
        val originalPosition = buffer.position()
        buffer.get(i420Data)
        buffer.position(originalPosition)

        // SDK sends I420 format - convert to NV21 for Android's YuvImage
        val nv21Data = convertI420toNV21(i420Data, width, height)

        val yuvImage = YuvImage(nv21Data, ImageFormat.NV21, width, height, null)
        val out = ByteArrayOutputStream()
        yuvImage.compressToJpeg(Rect(0, 0, width, height), 85, out)
        return out.toByteArray()
    }

    // Convert I420 (YYYYYYYY:UU:VV) to NV21 (YYYYYYYY:VUVU)
    private fun convertI420toNV21(input: ByteArray, width: Int, height: Int): ByteArray {
        val output = ByteArray(input.size)
        val size = width * height
        val quarter = size / 4

        // Copy Y plane (unchanged)
        input.copyInto(output, 0, 0, size)

        // Interleave U and V planes into VU order
        for (n in 0 until quarter) {
            output[size + n * 2] = input[size + quarter + n]     // V first
            output[size + n * 2 + 1] = input[size + n]           // U second
        }
        return output
    }

    private fun stopStreaming() {
        Log.i(TAG, "stopStreaming() called")
        streamSession?.close()
        streamSession = null
        isStreaming.value = false
        isCameraStreamStarted = false  // Reset guard for next session
        frameCount.value = 0
        roomId.value = null
        roomCode.value = null
        participantId.value = null
        // Cleanup encryption
        encryptionManager.cleanup()
        isEncryptionEnabled.value = false
        lifecycleScope.launch(Dispatchers.IO) {
            webSocketSession?.close()
            webSocketSession = null
        }
        sessionStatus.value = "Stopped"
    }

    private fun shareRoomCode() {
        val code = roomCode.value ?: return
        val shareText = """
            |Join my Remote Pair-Eyes session!
            |
            |Room Code: $code
            |
            |Open the dashboard at http://192.168.100.155:5173 and enter this code to join.
        """.trimMargin()

        val sendIntent = Intent().apply {
            action = Intent.ACTION_SEND
            putExtra(Intent.EXTRA_TEXT, shareText)
            type = "text/plain"
        }
        val shareIntent = Intent.createChooser(sendIntent, "Share Room Code")
        startActivity(shareIntent)
    }

    private fun copyRoomCodeToClipboard() {
        val code = roomCode.value ?: return
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = ClipData.newPlainText("Room Code", code)
        clipboard.setPrimaryClip(clip)
        Toast.makeText(this, "Code copied: $code", Toast.LENGTH_SHORT).show()
        speakInstruction("Code copied")
    }

    private fun capturePhoto() {
        lifecycleScope.launch {
            streamSession?.capturePhoto()?.fold(
                onSuccess = { photo ->
                    Log.i(TAG, "Photo captured")
                    savePhoto(photo)
                    speakInstruction("Photo captured")
                },
                onFailure = { error ->
                    Log.e(TAG, "Photo capture failed: $error")
                }
            )
        }
    }

    private fun savePhoto(photo: PhotoData) {
        try {
            val bytes: ByteArray = when (photo) {
                is PhotoData.Bitmap -> {
                    val stream = ByteArrayOutputStream()
                    photo.bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, stream)
                    stream.toByteArray()
                }
                is PhotoData.HEIC -> {
                    val buffer = photo.data
                    val arr = ByteArray(buffer.remaining())
                    buffer.get(arr)
                    arr
                }
            }
            val file = File(getExternalFilesDir(null), "snapshot_${System.currentTimeMillis()}.jpg")
            FileOutputStream(file).use { fos -> fos.write(bytes) }
            Log.i(TAG, "Photo saved: ${file.absolutePath}")
        } catch (e: Exception) {
            Log.e(TAG, "Error saving photo", e)
        }
    }

    private fun startAudioRecording() {
        if (mediaRecorder != null) return
        try {
            audioOutputFile = File(cacheDir, "audio_${System.currentTimeMillis()}.3gp")
            mediaRecorder = MediaRecorder(this).apply {
                setAudioSource(MediaRecorder.AudioSource.MIC)
                setOutputFormat(MediaRecorder.OutputFormat.THREE_GPP)
                setAudioEncoder(MediaRecorder.AudioEncoder.AMR_NB)
                setOutputFile(audioOutputFile?.absolutePath)
                prepare()
                start()
            }
            Log.d(TAG, "Audio recording started")
        } catch (e: IOException) {
            Log.e(TAG, "Failed to start audio", e)
        }
    }

    private fun stopAudioRecordingAndSend() {
        mediaRecorder?.apply {
            stop()
            release()
        }
        mediaRecorder = null

        audioOutputFile?.let { file ->
            if (file.exists()) {
                lifecycleScope.launch(Dispatchers.IO) {
                    try {
                        val audioBytes = file.readBytes()
                        val base64Audio = Base64.encodeToString(audioBytes, Base64.NO_WRAP)
                        val jsonMessage = JSONObject().apply {
                            put("type", "audio")
                            put("data", base64Audio)
                        }
                        webSocketSession?.send(jsonMessage.toString())
                        Log.d(TAG, "Audio sent")
                        file.delete()
                    } catch (e: Exception) {
                        Log.e(TAG, "Error sending audio", e)
                    }
                }
            }
        }
    }

    private fun requestAndroidPermissions() {
        val required = arrayOf(
            Manifest.permission.BLUETOOTH_CONNECT,
            Manifest.permission.BLUETOOTH_SCAN,
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.RECORD_AUDIO
        )
        val needed = required.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (needed.isNotEmpty()) {
            androidPermissionLauncher.launch(needed.toTypedArray())
        }
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts.language = Locale.US
            Log.d(TAG, "TTS initialized")
        } else {
            Log.e(TAG, "TTS init failed")
        }
    }

    private fun speakInstruction(text: String) {
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "instruction")
    }

    // ===== WebRTC Voice Chat =====

    private fun initializeWebRTC() {
        if (peerConnectionFactory != null) return

        // Check for RECORD_AUDIO permission before initializing
        val hasAudioPermission = ContextCompat.checkSelfPermission(
            this, Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasAudioPermission) {
            Log.e(TAG, "RECORD_AUDIO permission not granted - cannot capture audio!")
            // Request permission
            requestAndroidPermissions()
            // Don't create audio source without permission - it will be silent!
        }

        val options = PeerConnectionFactory.InitializationOptions.builder(this)
            .setEnableInternalTracer(true)
            .createInitializationOptions()
        PeerConnectionFactory.initialize(options)

        // Create AudioDeviceModule for proper audio capture and playback
        // This is CRITICAL - without it, WebRTC cannot access the microphone or speaker
        audioDeviceModule = JavaAudioDeviceModule.builder(this)
            .setUseHardwareAcousticEchoCanceler(true)
            .setUseHardwareNoiseSuppressor(true)
            .setAudioRecordErrorCallback(object : JavaAudioDeviceModule.AudioRecordErrorCallback {
                override fun onWebRtcAudioRecordInitError(errorMessage: String) {
                    Log.e(TAG, "AudioRecord init error: $errorMessage")
                }
                override fun onWebRtcAudioRecordStartError(errorCode: JavaAudioDeviceModule.AudioRecordStartErrorCode, errorMessage: String) {
                    Log.e(TAG, "AudioRecord start error ($errorCode): $errorMessage")
                }
                override fun onWebRtcAudioRecordError(errorMessage: String) {
                    Log.e(TAG, "AudioRecord error: $errorMessage")
                }
            })
            .setAudioTrackErrorCallback(object : JavaAudioDeviceModule.AudioTrackErrorCallback {
                override fun onWebRtcAudioTrackInitError(errorMessage: String) {
                    Log.e(TAG, "AudioTrack init error: $errorMessage")
                }
                override fun onWebRtcAudioTrackStartError(errorCode: JavaAudioDeviceModule.AudioTrackStartErrorCode, errorMessage: String) {
                    Log.e(TAG, "AudioTrack start error ($errorCode): $errorMessage")
                }
                override fun onWebRtcAudioTrackError(errorMessage: String) {
                    Log.e(TAG, "AudioTrack error: $errorMessage")
                }
            })
            .createAudioDeviceModule()

        Log.i(TAG, "AudioDeviceModule created successfully")

        peerConnectionFactory = PeerConnectionFactory.builder()
            .setAudioDeviceModule(audioDeviceModule)
            .setOptions(PeerConnectionFactory.Options())
            .createPeerConnectionFactory()

        // Create local audio track ONLY if we have permission
        if (hasAudioPermission) {
            createLocalAudioTrack()
        } else {
            Log.w(TAG, "Skipping audio track creation - waiting for permission")
        }

        Log.i(TAG, "WebRTC initialized, hasAudioPermission=$hasAudioPermission")
    }

    private fun createLocalAudioTrack() {
        if (localAudioTrack != null) {
            Log.d(TAG, "Local audio track already exists")
            return
        }

        val audioConstraints = MediaConstraints().apply {
            // Add constraints for better audio capture
            mandatory.add(MediaConstraints.KeyValuePair("googEchoCancellation", "true"))
            mandatory.add(MediaConstraints.KeyValuePair("googAutoGainControl", "true"))
            mandatory.add(MediaConstraints.KeyValuePair("googNoiseSuppression", "true"))
        }
        val audioSource = peerConnectionFactory?.createAudioSource(audioConstraints)
        localAudioTrack = peerConnectionFactory?.createAudioTrack("audio0", audioSource)
        // Enable local audio track by default (important - tracks start disabled!)
        localAudioTrack?.setEnabled(true)

        Log.i(TAG, "Local audio track created and enabled=${localAudioTrack?.enabled()}")
    }

    private fun createPeerConnection(targetId: String): PeerConnection? {
        initializeWebRTC()

        // Ensure local audio track exists if we have permission (handles late permission grants)
        if (localAudioTrack == null) {
            val hasAudioPermission = ContextCompat.checkSelfPermission(
                this, Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            if (hasAudioPermission) {
                Log.i(TAG, "createPeerConnection: Creating audio track (permission granted after init)")
                createLocalAudioTrack()
            } else {
                Log.w(TAG, "createPeerConnection: No audio permission - voice chat will be receive-only!")
            }
        }

        val iceServers = listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer()
        )

        val config = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        }

        val observer = object : PeerConnection.Observer {
            override fun onSignalingChange(state: PeerConnection.SignalingState?) {
                Log.d(TAG, "Signaling state: $state")
            }

            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
                Log.d(TAG, "ICE connection state: $state")
                when (state) {
                    PeerConnection.IceConnectionState.CONNECTED -> {
                        isInCall.value = true
                        // Request audio focus for voice call
                        val focusRequest = android.media.AudioFocusRequest.Builder(android.media.AudioManager.AUDIOFOCUS_GAIN)
                            .setAudioAttributes(
                                android.media.AudioAttributes.Builder()
                                    .setUsage(android.media.AudioAttributes.USAGE_VOICE_COMMUNICATION)
                                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SPEECH)
                                    .build()
                            )
                            .build()
                        val focusResult = audioManager.requestAudioFocus(focusRequest)
                        Log.i(TAG, "Audio focus request result: ${if (focusResult == android.media.AudioManager.AUDIOFOCUS_REQUEST_GRANTED) "GRANTED" else "FAILED"}")

                        // Enable speaker mode for voice call
                        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
                        audioManager.isSpeakerphoneOn = true
                        // Ensure volume is up
                        val maxVolume = audioManager.getStreamMaxVolume(AudioManager.STREAM_VOICE_CALL)
                        audioManager.setStreamVolume(AudioManager.STREAM_VOICE_CALL, maxVolume, 0)
                        Log.i(TAG, "Speaker mode enabled for voice call, volume set to max ($maxVolume)")
                        speakInstruction("Voice connected")
                    }
                    PeerConnection.IceConnectionState.DISCONNECTED,
                    PeerConnection.IceConnectionState.FAILED -> {
                        // Restore normal audio mode
                        audioManager.mode = AudioManager.MODE_NORMAL
                        audioManager.isSpeakerphoneOn = false
                        removePeerConnection(targetId)
                    }
                    else -> {}
                }
            }

            override fun onIceConnectionReceivingChange(receiving: Boolean) {}

            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {
                Log.d(TAG, "ICE gathering state: $state")
            }

            override fun onIceCandidate(candidate: IceCandidate?) {
                candidate?.let {
                    sendIceCandidate(targetId, it)
                }
            }

            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}

            override fun onAddStream(stream: MediaStream?) {
                Log.d(TAG, "Remote stream added with ${stream?.audioTracks?.size ?: 0} audio tracks")
                // Enable all audio tracks in the stream for playback
                stream?.audioTracks?.forEach { audioTrack ->
                    audioTrack.setEnabled(true)
                    Log.i(TAG, "Enabled remote audio track: ${audioTrack.id()}")
                }
            }

            override fun onRemoveStream(stream: MediaStream?) {
                Log.d(TAG, "Remote stream removed")
            }

            override fun onDataChannel(channel: DataChannel?) {}

            override fun onRenegotiationNeeded() {}

            override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {
                Log.d(TAG, "Remote track added: ${receiver?.track()?.kind()}")
                // Enable the track for playback
                receiver?.track()?.setEnabled(true)
                if (receiver?.track()?.kind() == "audio") {
                    Log.i(TAG, "Remote audio track enabled for playback")
                }
            }
        }

        val pc = peerConnectionFactory?.createPeerConnection(config, observer)

        // Add local audio track
        localAudioTrack?.let { track ->
            val sender = pc?.addTrack(track, listOf("stream0"))
            Log.i(TAG, "Added local audio track to peer connection: track.enabled=${track.enabled()}, sender=${sender?.id()}")
        } ?: run {
            Log.e(TAG, "Local audio track is NULL - cannot add to peer connection!")
        }

        return pc
    }

    private fun startVoiceCall(targetId: String, targetName: String) {
        lifecycleScope.launch(Dispatchers.Main) {
            val pc = createPeerConnection(targetId) ?: return@launch
            peerConnections[targetId] = pc

            val constraints = MediaConstraints().apply {
                mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "true"))
            }

            pc.createOffer(object : SdpObserver {
                override fun onCreateSuccess(sdp: SessionDescription?) {
                    sdp?.let {
                        pc.setLocalDescription(object : SdpObserver {
                            override fun onSetSuccess() {
                                sendWebRTCSignal(targetId, "offer", it)
                            }
                            override fun onSetFailure(error: String?) {
                                Log.e(TAG, "Failed to set local description: $error")
                            }
                            override fun onCreateSuccess(p0: SessionDescription?) {}
                            override fun onCreateFailure(p0: String?) {}
                        }, it)
                    }
                }
                override fun onSetSuccess() {}
                override fun onCreateFailure(error: String?) {
                    Log.e(TAG, "Failed to create offer: $error")
                }
                override fun onSetFailure(error: String?) {}
            }, constraints)

            Log.i(TAG, "Starting voice call with $targetName")
        }
    }

    private fun handleWebRTCOffer(senderId: String, senderName: String, sdp: String) {
        lifecycleScope.launch(Dispatchers.Main) {
            val pc = createPeerConnection(senderId) ?: return@launch
            peerConnections[senderId] = pc

            val offer = SessionDescription(SessionDescription.Type.OFFER, sdp)
            pc.setRemoteDescription(object : SdpObserver {
                override fun onSetSuccess() {
                    val constraints = MediaConstraints().apply {
                        mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "true"))
                    }
                    pc.createAnswer(object : SdpObserver {
                        override fun onCreateSuccess(answer: SessionDescription?) {
                            answer?.let {
                                // Log SDP to check if audio track is included
                                val hasAudio = it.description.contains("m=audio")
                                val audioDir = if (it.description.contains("a=sendrecv")) "sendrecv"
                                    else if (it.description.contains("a=sendonly")) "sendonly"
                                    else if (it.description.contains("a=recvonly")) "recvonly"
                                    else "inactive"
                                Log.i(TAG, "Answer SDP: hasAudio=$hasAudio, direction=$audioDir")

                                pc.setLocalDescription(object : SdpObserver {
                                    override fun onSetSuccess() {
                                        sendWebRTCSignal(senderId, "answer", it)
                                    }
                                    override fun onSetFailure(error: String?) {}
                                    override fun onCreateSuccess(p0: SessionDescription?) {}
                                    override fun onCreateFailure(p0: String?) {}
                                }, it)
                            }
                        }
                        override fun onSetSuccess() {}
                        override fun onCreateFailure(error: String?) {
                            Log.e(TAG, "Failed to create answer: $error")
                        }
                        override fun onSetFailure(error: String?) {}
                    }, constraints)
                }
                override fun onCreateSuccess(p0: SessionDescription?) {}
                override fun onCreateFailure(p0: String?) {}
                override fun onSetFailure(error: String?) {
                    Log.e(TAG, "Failed to set remote description: $error")
                }
            }, offer)

            speakInstruction("$senderName is calling")
        }
    }

    private fun handleWebRTCAnswer(senderId: String, sdp: String) {
        val pc = peerConnections[senderId] ?: return
        val answer = SessionDescription(SessionDescription.Type.ANSWER, sdp)
        pc.setRemoteDescription(object : SdpObserver {
            override fun onSetSuccess() {
                Log.i(TAG, "Remote description set successfully")
            }
            override fun onSetFailure(error: String?) {
                Log.e(TAG, "Failed to set remote description: $error")
            }
            override fun onCreateSuccess(p0: SessionDescription?) {}
            override fun onCreateFailure(p0: String?) {}
        }, answer)
    }

    private fun handleWebRTCIceCandidate(senderId: String, candidateJson: JSONObject) {
        val pc = peerConnections[senderId] ?: return
        try {
            val candidate = IceCandidate(
                candidateJson.optString("sdpMid", ""),
                candidateJson.optInt("sdpMLineIndex", 0),
                candidateJson.getString("candidate")
            )
            pc.addIceCandidate(candidate)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to add ICE candidate", e)
        }
    }

    private fun sendWebRTCSignal(targetId: String, signalType: String, sdp: SessionDescription) {
        val payload = JSONObject().apply {
            put("type", sdp.type.name.lowercase())
            put("sdp", sdp.description)
        }
        val msg = JSONObject().apply {
            put("type", "webrtc_signal")
            put("timestamp", System.currentTimeMillis())
            put("messageId", java.util.UUID.randomUUID().toString())
            put("targetId", targetId)
            put("signalType", signalType)
            put("payload", payload)
        }
        lifecycleScope.launch(Dispatchers.IO) {
            webSocketSession?.send(msg.toString())
        }
    }

    private fun sendIceCandidate(targetId: String, candidate: IceCandidate) {
        val payload = JSONObject().apply {
            put("candidate", candidate.sdp)
            put("sdpMid", candidate.sdpMid)
            put("sdpMLineIndex", candidate.sdpMLineIndex)
        }
        val msg = JSONObject().apply {
            put("type", "webrtc_signal")
            put("timestamp", System.currentTimeMillis())
            put("messageId", java.util.UUID.randomUUID().toString())
            put("targetId", targetId)
            put("signalType", "ice-candidate")
            put("payload", payload)
        }
        lifecycleScope.launch(Dispatchers.IO) {
            webSocketSession?.send(msg.toString())
        }
    }

    private fun toggleMute() {
        // Toggle mute state first, then apply to track
        isMuted.value = !isMuted.value
        // setEnabled(true) = unmuted, setEnabled(false) = muted
        localAudioTrack?.setEnabled(!isMuted.value)
        Log.d(TAG, "Audio muted: ${isMuted.value}, track enabled: ${!isMuted.value}")
        speakInstruction(if (isMuted.value) "Muted" else "Unmuted")
    }

    private fun endVoiceCall() {
        peerConnections.values.forEach { it.close() }
        peerConnections.clear()
        isInCall.value = false
        remotePeers.value = emptyList()
        speakInstruction("Call ended")
    }

    private fun removePeerConnection(peerId: String) {
        peerConnections[peerId]?.close()
        peerConnections.remove(peerId)
        if (peerConnections.isEmpty()) {
            isInCall.value = false
        }
    }

    private fun cleanupWebRTC() {
        endVoiceCall()
        localAudioTrack?.dispose()
        localAudioTrack = null
        peerConnectionFactory?.dispose()
        peerConnectionFactory = null
        // Release AudioDeviceModule last (after factory that uses it)
        audioDeviceModule?.release()
        audioDeviceModule = null
    }

    override fun onDestroy() {
        super.onDestroy()
        tts.stop()
        tts.shutdown()
        cleanupWebRTC()
        stopStreaming()
        httpClient.close()
    }
}

@Composable
fun MainScreen(
    connectionStatus: String,
    sessionStatus: String,
    roomCode: String?,
    isStreaming: Boolean,
    currentFrame: android.graphics.Bitmap?,
    isInCall: Boolean,
    isMuted: Boolean,
    isEncrypted: Boolean,
    annotations: List<AnnotationData>,
    expertsInRoom: Map<String, String>,
    onRegister: () -> Unit,
    onStartStream: () -> Unit,
    onStopStream: () -> Unit,
    onCapturePhoto: () -> Unit,
    onRecordAudio: (Boolean) -> Unit,
    onToggleMute: () -> Unit,
    onEndCall: () -> Unit,
    onStartCall: (String, String) -> Unit,
    onShareRoom: () -> Unit,
    onCopyCode: () -> Unit
) {
    var isRecording by remember { mutableStateOf(false) }
    var showQuickControls by remember { mutableStateOf(false) }

    Box(modifier = Modifier.fillMaxSize()) {
    Column(
        modifier = Modifier.fillMaxSize(),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        // STICKY HEADER - Room code always visible at top
        if (roomCode != null) {
            Surface(
                color = MaterialTheme.colorScheme.primaryContainer,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text(
                            text = "Room Code:",
                            style = MaterialTheme.typography.labelSmall
                        )
                        Text(
                            text = roomCode,
                            style = MaterialTheme.typography.headlineMedium,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = onCopyCode,
                            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.secondary)
                        ) {
                            Text("Copy")
                        }
                        Button(onClick = onShareRoom) {
                            Text("Share")
                        }
                    }
                }
            }
            // Encryption status bar - encryption currently disabled due to Web Crypto API / Android crypto incompatibility
            // Show neutral status instead of misleading "waiting for expert" message
            Surface(
                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = "🔗 Connected to room",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                )
            }
        }

        // Scrollable content area
        val scrollState = rememberScrollState()
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(scrollState)
                .padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text(
                text = "Remote Pair-Eyes",
                style = MaterialTheme.typography.headlineMedium
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(text = "Status: $connectionStatus", style = MaterialTheme.typography.bodySmall)
            Text(text = "Session: $sessionStatus", style = MaterialTheme.typography.bodySmall)
            Spacer(modifier = Modifier.height(8.dp))

        // Video Preview with Annotation Overlay
        if (currentFrame != null) {
            val aspectRatio = currentFrame.width.toFloat() / currentFrame.height.toFloat()

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(aspectRatio)
                    .padding(8.dp)
            ) {
                // Video frame
                androidx.compose.foundation.Image(
                    bitmap = currentFrame.asImageBitmap(),
                    contentDescription = "Video Feed",
                    modifier = Modifier.fillMaxSize(),
                    contentScale = androidx.compose.ui.layout.ContentScale.Fit
                )

                // Annotation overlay Canvas
                Canvas(modifier = Modifier.fillMaxSize()) {
                    val canvasWidth = size.width
                    val canvasHeight = size.height

                    annotations.forEach { annotation: AnnotationData ->
                        // Convert color from Long to Compose Color
                        val annotationColor = Color(annotation.color.toInt())

                        when (annotation.tool) {
                            "freehand" -> {
                                if (annotation.points.size > 1) {
                                    val path = Path().apply {
                                        val first = annotation.points.first()
                                        moveTo(first.x * canvasWidth, first.y * canvasHeight)
                                        annotation.points.drop(1).forEach { point ->
                                            lineTo(point.x * canvasWidth, point.y * canvasHeight)
                                        }
                                    }
                                    drawPath(
                                        path = path,
                                        color = annotationColor,
                                        style = Stroke(width = annotation.strokeWidth * 2)
                                    )
                                }
                            }
                            "arrow" -> {
                                if (annotation.points.size >= 2) {
                                    val start = annotation.points.first()
                                    val end = annotation.points.last()
                                    val startX = start.x * canvasWidth
                                    val startY = start.y * canvasHeight
                                    val endX = end.x * canvasWidth
                                    val endY = end.y * canvasHeight

                                    // Draw line
                                    drawLine(
                                        color = annotationColor,
                                        start = androidx.compose.ui.geometry.Offset(startX, startY),
                                        end = androidx.compose.ui.geometry.Offset(endX, endY),
                                        strokeWidth = annotation.strokeWidth * 2
                                    )

                                    // Draw arrowhead
                                    val angle = kotlin.math.atan2(endY - startY, endX - startX)
                                    val arrowLength = 20f
                                    val arrowAngle = Math.PI / 6

                                    val arrowPath = Path().apply {
                                        moveTo(endX, endY)
                                        lineTo(
                                            (endX - arrowLength * kotlin.math.cos(angle - arrowAngle)).toFloat(),
                                            (endY - arrowLength * kotlin.math.sin(angle - arrowAngle)).toFloat()
                                        )
                                        moveTo(endX, endY)
                                        lineTo(
                                            (endX - arrowLength * kotlin.math.cos(angle + arrowAngle)).toFloat(),
                                            (endY - arrowLength * kotlin.math.sin(angle + arrowAngle)).toFloat()
                                        )
                                    }
                                    drawPath(
                                        path = arrowPath,
                                        color = annotationColor,
                                        style = Stroke(width = annotation.strokeWidth * 2)
                                    )
                                }
                            }
                            "circle" -> {
                                if (annotation.points.size >= 2) {
                                    val center = annotation.points.first()
                                    val edge = annotation.points.last()
                                    val centerX = center.x * canvasWidth
                                    val centerY = center.y * canvasHeight
                                    val edgeX = edge.x * canvasWidth
                                    val edgeY = edge.y * canvasHeight
                                    val radius = kotlin.math.sqrt(
                                        (edgeX - centerX) * (edgeX - centerX) +
                                        (edgeY - centerY) * (edgeY - centerY)
                                    )

                                    drawCircle(
                                        color = annotationColor,
                                        radius = radius,
                                        center = androidx.compose.ui.geometry.Offset(centerX, centerY),
                                        style = Stroke(width = annotation.strokeWidth * 2)
                                    )
                                }
                            }
                            "rectangle" -> {
                                if (annotation.points.size >= 2) {
                                    val p1 = annotation.points.first()
                                    val p2 = annotation.points.last()
                                    val left = minOf(p1.x, p2.x) * canvasWidth
                                    val top = minOf(p1.y, p2.y) * canvasHeight
                                    val right = maxOf(p1.x, p2.x) * canvasWidth
                                    val bottom = maxOf(p1.y, p2.y) * canvasHeight

                                    drawRect(
                                        color = annotationColor,
                                        topLeft = androidx.compose.ui.geometry.Offset(left, top),
                                        size = androidx.compose.ui.geometry.Size(right - left, bottom - top),
                                        style = Stroke(width = annotation.strokeWidth * 2)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        } else {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(300.dp)
                    .padding(8.dp),
                contentAlignment = Alignment.Center
            ) {
                Text("No video feed", style = MaterialTheme.typography.bodyLarge)
            }
        }

        Spacer(modifier = Modifier.height(8.dp))

        // Control buttons in a row
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceEvenly
        ) {
            Button(onClick = onRegister, modifier = Modifier.weight(1f).padding(4.dp)) {
                Text("Register", style = MaterialTheme.typography.bodySmall)
            }

            if (!isStreaming) {
                Button(onClick = onStartStream, modifier = Modifier.weight(1f).padding(4.dp)) {
                    Text("Start", style = MaterialTheme.typography.bodySmall)
                }
            } else {
                Button(onClick = onStopStream, modifier = Modifier.weight(1f).padding(4.dp)) {
                    Text("Stop", style = MaterialTheme.typography.bodySmall)
                }
            }

            if (isStreaming) {
                Button(onClick = onCapturePhoto, modifier = Modifier.weight(1f).padding(4.dp)) {
                    Text("Photo", style = MaterialTheme.typography.bodySmall)
                }
            }
        }

        Spacer(modifier = Modifier.height(8.dp))

        Button(
            onClick = {
                isRecording = !isRecording
                onRecordAudio(isRecording)
            }
        ) {
            Text(if (isRecording) "Stop Recording" else "Record Audio")
        }

        // Voice Chat Controls
        if (isStreaming && roomCode != null) {
            Spacer(modifier = Modifier.height(8.dp))
            HorizontalDivider()
            Spacer(modifier = Modifier.height(8.dp))

            Text(
                text = if (isInCall) "Voice Chat Active" else "Voice Chat",
                style = MaterialTheme.typography.titleSmall
            )

            Spacer(modifier = Modifier.height(8.dp))

            if (isInCall) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceEvenly
                ) {
                    Button(
                        onClick = onToggleMute,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (isMuted) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
                        )
                    ) {
                        Text(if (isMuted) "Unmute" else "Mute")
                    }

                    Button(
                        onClick = onEndCall,
                        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)
                    ) {
                        Text("End Call")
                    }
                }
            } else {
                // Show call button if experts are in the room
                if (expertsInRoom.isNotEmpty()) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        expertsInRoom.forEach { (expertId, expertName) ->
                            Button(
                                onClick = { onStartCall(expertId, expertName) },
                                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
                            ) {
                                Text("Call $expertName")
                            }
                            Spacer(modifier = Modifier.height(4.dp))
                        }
                    }
                } else {
                    Text(
                        text = "Waiting for expert to join...",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
        } // Close inner scrollable Column
    } // Close outer Column

    // Floating Quick Controls Button (FAB) - always visible at bottom right
    if (isStreaming && roomCode != null) {
        androidx.compose.material3.FloatingActionButton(
            onClick = { showQuickControls = !showQuickControls },
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(16.dp),
            containerColor = if (showQuickControls) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.primary
        ) {
            Text(if (showQuickControls) "✕" else "⚙")
        }

        // Quick Controls Panel (overlay)
        if (showQuickControls) {
            Surface(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .padding(bottom = 80.dp, start = 16.dp, end = 16.dp),
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.95f),
                shadowElevation = 8.dp,
                shape = MaterialTheme.shapes.medium
            ) {
                Column(
                    modifier = Modifier.padding(16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text("Quick Controls", style = MaterialTheme.typography.titleSmall)
                    Spacer(modifier = Modifier.height(8.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceEvenly
                    ) {
                        Button(onClick = onCapturePhoto) {
                            Text("📷 Photo")
                        }
                        Button(
                            onClick = {
                                isRecording = !isRecording
                                onRecordAudio(isRecording)
                            },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (isRecording) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
                            )
                        ) {
                            Text(if (isRecording) "⏹ Stop" else "🎤 Record")
                        }
                    }

                    Spacer(modifier = Modifier.height(8.dp))

                    // Voice chat quick controls
                    if (isInCall) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceEvenly
                        ) {
                            Button(
                                onClick = onToggleMute,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = if (isMuted) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
                                )
                            ) {
                                Text(if (isMuted) "🔇 Unmute" else "🔊 Mute")
                            }
                            Button(
                                onClick = onEndCall,
                                colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)
                            ) {
                                Text("📵 End Call")
                            }
                        }
                    } else if (expertsInRoom.isNotEmpty()) {
                        val firstExpert = expertsInRoom.entries.first()
                        Button(
                            onClick = { onStartCall(firstExpert.key, firstExpert.value) },
                            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
                        ) {
                            Text("📞 Call ${firstExpert.value}")
                        }
                    }
                }
            }
        }
    }
    } // Close Box
}

// Data class for annotations received from dashboard
data class AnnotationData(
    val id: String,
    val tool: String, // "freehand", "arrow", "circle", "rectangle"
    val points: List<PointF>,
    val color: Long, // Android Color as Long
    val strokeWidth: Float,
    val createdAt: Long,
    val duration: Long = 5000L // Default 5 seconds
)

data class PointF(val x: Float, val y: Float)
