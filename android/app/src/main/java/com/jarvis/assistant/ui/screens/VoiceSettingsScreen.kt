package com.jarvis.assistant.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jarvis.assistant.core.AssistantSettings
import com.jarvis.assistant.ui.components.HudBadge
import com.jarvis.assistant.ui.components.HudButton
import com.jarvis.assistant.ui.components.HudCard
import com.jarvis.assistant.ui.components.HudSectionTitle
import com.jarvis.assistant.ui.state.JarvisUiState
import com.jarvis.assistant.ui.theme.JarvisColors
import com.jarvis.assistant.ui.theme.JetBrainsMonoFont
import com.jarvis.assistant.voice.SpeechInputEngine
import com.jarvis.assistant.wakeword.WakeWordStatus

@Composable
fun VoiceSettingsScreen(
    state: JarvisUiState,
    wakeWord: WakeWordStatus,
    onSaveCredentials: (url: String, token: String, userName: String) -> Unit,
    onClearToken: () -> Unit,
    onUpdateSettings: ((AssistantSettings) -> AssistantSettings) -> Unit,
    onToggleWakeWord: (Boolean) -> Unit,
    onTestGreeting: () -> Unit,
) {
    var baseUrl by remember(state.settings.backendBaseUrl) { mutableStateOf(state.settings.backendBaseUrl) }
    var tokenInput by remember { mutableStateOf("") }
    var userName by remember(state.settings.userDisplayName) { mutableStateOf(state.settings.userDisplayName) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(JarvisColors.Background)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            HudSectionTitle("Backend Connection & Security")
            HudCard {
                Text("DEVICE ID: ${state.deviceId}", fontFamily = JetBrainsMonoFont, fontSize = 10.sp, color = JarvisColors.TextMuted)
                Text(
                    text = if (state.encryptedStorageReady) "KEYSTORE: ENCRYPTED" else "KEYSTORE: UNAVAILABLE",
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 10.sp,
                    color = if (state.encryptedStorageReady) JarvisColors.Cyan else JarvisColors.Danger,
                )
                Spacer(Modifier.height(8.dp))
                HudInputField(baseUrl, { baseUrl = it }, "https://your-jarvis-backend.example (or http://10.0.2.2:3000 debug)")
                Spacer(Modifier.height(6.dp))
                HudInputField(
                    tokenInput,
                    { tokenInput = it },
                    if (state.tokenConfigured) "Token stored securely (enter new to rotate)" else "Device Bearer token (DEVICE_TOKENS)",
                )
                Spacer(Modifier.height(6.dp))
                HudInputField(userName, { userName = it }, "Your name (e.g. Santhosh)")
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    HudButton("SAVE & CONNECT", onClick = {
                        onSaveCredentials(baseUrl, tokenInput, userName)
                        tokenInput = ""
                    }, filled = true)
                    if (state.tokenConfigured) {
                        HudButton("CLEAR TOKEN", onClick = onClearToken, accent = JarvisColors.Danger)
                    }
                }
            }
        }

        item {
            HudSectionTitle("Voice & Language (STT / TTS)")
            HudCard {
                Text("INPUT LOCALE", fontFamily = JetBrainsMonoFont, fontSize = 10.sp, color = JarvisColors.Cyan)
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    SpeechInputEngine.SUPPORTED_LOCALES.forEach { loc ->
                        HudButton(
                            label = loc,
                            onClick = { onUpdateSettings { it.copy(inputLocale = loc, ttsLocale = loc) } },
                            accent = if (state.settings.inputLocale == loc) JarvisColors.Cyan else JarvisColors.TextMuted,
                            filled = state.settings.inputLocale == loc,
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                SettingToggleRow("Speak Replies (TTS)", state.settings.speakReplies) { v ->
                    onUpdateSettings { it.copy(speakReplies = v) }
                }
                SettingToggleRow("Follow-up Conversation", state.settings.followUpConversation) { v ->
                    onUpdateSettings { it.copy(followUpConversation = v) }
                }
                SettingToggleRow("Allow Barge-In Interruption", state.settings.allowBargeIn) { v ->
                    onUpdateSettings { it.copy(allowBargeIn = v) }
                }
                Text("SPEECH RATE: ${"%.2f".format(state.settings.speechRate)}x", fontFamily = JetBrainsMonoFont, fontSize = 10.sp, color = JarvisColors.TextMuted)
                Slider(
                    value = state.settings.speechRate,
                    onValueChange = { r -> onUpdateSettings { it.copy(speechRate = r) } },
                    valueRange = 0.7f..1.5f,
                    colors = SliderDefaults.colors(thumbColor = JarvisColors.Cyan, activeTrackColor = JarvisColors.Cyan),
                )
                Text("PITCH: ${"%.2f".format(state.settings.pitch)}x", fontFamily = JetBrainsMonoFont, fontSize = 10.sp, color = JarvisColors.TextMuted)
                Slider(
                    value = state.settings.pitch,
                    onValueChange = { p -> onUpdateSettings { it.copy(pitch = p) } },
                    valueRange = 0.7f..1.4f,
                    colors = SliderDefaults.colors(thumbColor = JarvisColors.Cyan, activeTrackColor = JarvisColors.Cyan),
                )
            }
        }

        item {
            HudSectionTitle("Wake Word — Hey Jarvis (Local Only)")
            HudCard(borderColor = if (wakeWord.running) JarvisColors.Cyan else JarvisColors.Border) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Foreground Mic Monitor", fontSize = 14.sp, color = JarvisColors.TextPrimary)
                    Switch(
                        checked = wakeWord.running,
                        onCheckedChange = onToggleWakeWord,
                        colors = SwitchDefaults.colors(checkedThumbColor = JarvisColors.Cyan),
                    )
                }
                Spacer(Modifier.height(4.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    HudBadge(if (wakeWord.cloudAudioStreaming) "CLOUD ON" else "ZERO CLOUD AUDIO", JarvisColors.Cyan)
                    HudBadge(
                        if (wakeWord.neuralModelLoaded) "KWS LOADED" else "MODEL REQUIRED",
                        if (wakeWord.neuralModelLoaded) JarvisColors.Cyan else JarvisColors.Warning,
                    )
                }
                Spacer(Modifier.height(6.dp))
                Text(wakeWord.engineName, fontFamily = JetBrainsMonoFont, fontSize = 10.sp, color = JarvisColors.TextMuted)
                Spacer(Modifier.height(4.dp))
                Text(wakeWord.restrictionNote, fontSize = 11.sp, color = JarvisColors.Warning)
                Spacer(Modifier.height(8.dp))
                HudButton("TEST GREETING (HI ${state.settings.userDisplayName.uppercase()})", onClick = onTestGreeting)
            }
        }
    }
}

@Composable
private fun SettingToggleRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, fontSize = 13.sp, color = JarvisColors.TextPrimary)
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            colors = SwitchDefaults.colors(checkedThumbColor = JarvisColors.Cyan),
        )
    }
}
