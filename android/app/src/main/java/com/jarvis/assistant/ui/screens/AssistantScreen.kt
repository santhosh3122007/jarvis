package com.jarvis.assistant.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Radio
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jarvis.assistant.R
import com.jarvis.assistant.data.cache.CachedMessage
import com.jarvis.assistant.ui.components.HudBadge
import com.jarvis.assistant.ui.components.HudButton
import com.jarvis.assistant.ui.components.HudCard
import com.jarvis.assistant.ui.components.StatusDot
import com.jarvis.assistant.ui.state.JarvisUiState
import com.jarvis.assistant.ui.theme.InterFont
import com.jarvis.assistant.ui.theme.JarvisColors
import com.jarvis.assistant.ui.theme.JetBrainsMonoFont
import com.jarvis.assistant.voice.SpeechOutputState
import com.jarvis.assistant.voice.SpeechRecognitionState
import com.jarvis.assistant.wakeword.WakeWordStatus

@Composable
fun AssistantScreen(
    state: JarvisUiState,
    speechIn: SpeechRecognitionState,
    speechOut: SpeechOutputState,
    handsFree: Boolean,
    wakeWord: WakeWordStatus,
    onSend: (String) -> Unit,
    onMicClick: () -> Unit,
    onToggleLoop: () -> Unit,
    onToggleSpeakReplies: () -> Unit,
    onStopSpeaking: () -> Unit,
    onCancelTask: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    var input by remember { mutableStateOf("") }
    val listState = rememberLazyListState()

    LaunchedEffect(state.messages.size) {
        if (state.messages.isNotEmpty()) {
            listState.animateScrollToItem(state.messages.lastIndex)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(JarvisColors.Background),
    ) {
        // HUD status bar (mirrors web ChatView header)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(JarvisColors.Surface)
                .border(0.5.dp, JarvisColors.Border)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                val activeDot = speechIn.isListening || speechOut.isSpeaking || state.backendOnline
                StatusDot(active = activeDot)
                Text(
                    text = when {
                        handsFree && speechIn.isListening -> "LOOP // LISTENING"
                        handsFree && speechOut.isSpeaking -> "LOOP // SPEAKING"
                        speechIn.isListening -> "MIC // LISTENING"
                        speechOut.isSpeaking -> "TTS // SPEAKING"
                        state.backendOnline -> "SYS // ONLINE"
                        state.settings.backendBaseUrl.isBlank() -> "SYS // SETUP NEEDED"
                        else -> "SYS // OFFLINE"
                    },
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 10.sp,
                    letterSpacing = 0.8.sp,
                    color = if (activeDot) JarvisColors.Cyan else JarvisColors.TextMuted,
                )
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (wakeWord.running) {
                    HudBadge("WAKE ON")
                }
                Text(
                    text = state.settings.inputLocale.uppercase(),
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 10.sp,
                    color = JarvisColors.TextMuted,
                )
            }
        }

        // Setup prompt when backend URL or token missing
        if (state.settings.backendBaseUrl.isBlank() || !state.tokenConfigured) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(JarvisColors.Surface)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = "Configure backend URL & device token in VOICE tab.",
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 10.sp,
                    color = JarvisColors.Warning,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                HudButton(label = "SETUP", onClick = onOpenSettings, accent = JarvisColors.Cyan)
            }
        }

        // Active task step tracker
        state.activeTask?.takeIf { it.steps.isNotEmpty() && (it.status == "awaiting_device" || it.status == "awaiting_confirmation" || it.status == "running") }?.let { task ->
            HudCard(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                borderColor = JarvisColors.Cyan,
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "TASK // ${task.status.uppercase()}",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        color = JarvisColors.Cyan,
                    )
                    Text(
                        text = "CANCEL",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        color = JarvisColors.Danger,
                        modifier = Modifier.clickable(onClick = onCancelTask),
                    )
                }
                Spacer(Modifier.height(4.dp))
                task.steps.forEach { step ->
                    Text(
                        text = "${step.index + 1}. ${step.toolName} [${step.status.uppercase()}]",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        color = JarvisColors.TextMuted,
                    )
                }
            }
        }

        // Messages list
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            if (state.messages.isEmpty() && !state.isBusy) {
                Column(
                    modifier = Modifier.fillMaxSize(),
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        modifier = Modifier
                            .size(64.dp)
                            .background(JarvisColors.SurfaceAlt, RoundedCornerShape(2.dp))
                            .border(1.dp, JarvisColors.Border, RoundedCornerShape(2.dp)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Image(
                            painter = painterResource(id = R.drawable.kira_logo),
                            contentDescription = "Kira Logo",
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.size(56.dp),
                        )
                    }
                    Spacer(Modifier.height(14.dp))
                    Text(
                        text = "JARVIS // READY",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 12.sp,
                        letterSpacing = 2.sp,
                        color = JarvisColors.TextPrimary,
                    )
                    Text(
                        text = "HI ${state.settings.userDisplayName.uppercase()} // ${state.settings.inputLocale.uppercase()}",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        color = JarvisColors.TextMuted,
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "TRY \"TIME ENNA\" · \"BATTERY STATUS\" · \"OPEN WHATSAPP\"",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 9.sp,
                        color = JarvisColors.TextSubtle,
                    )
                }
            } else {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items(state.messages, key = { it.id }) { msg ->
                        MessageBubble(msg)
                    }
                    if (state.isBusy) {
                        item(key = "typing") {
                            Text(
                                text = "_",
                                fontFamily = JetBrainsMonoFont,
                                fontSize = 18.sp,
                                color = JarvisColors.Cyan,
                                modifier = Modifier.padding(start = 8.dp),
                            )
                        }
                    }
                }
            }
        }

        // Live partial STT text
        if (speechIn.isListening && speechIn.partialText.isNotBlank()) {
            Text(
                text = "HEARING: ${speechIn.partialText}",
                fontFamily = JetBrainsMonoFont,
                fontSize = 10.sp,
                color = JarvisColors.Cyan,
                modifier = Modifier
                    .fillMaxWidth()
                    .background(JarvisColors.Surface)
                    .padding(horizontal = 12.dp, vertical = 4.dp),
            )
        }

        // Quick action chips
        val quickActions = remember {
            listOf(
                "TIME" to "What is the time?",
                "BATTERY" to "Check battery and device info",
                "BRIEFING" to "Give me my daily briefing",
                "WEATHER" to "What is the weather?",
            )
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 12.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            quickActions.forEach { (label, cmd) ->
                HudButton(
                    label = label,
                    onClick = { onSend(cmd) },
                    accent = JarvisColors.TextMuted,
                )
            }
            if (speechOut.isSpeaking) {
                HudButton(
                    label = "STOP VOICE",
                    onClick = onStopSpeaking,
                    accent = JarvisColors.Cyan,
                    filled = true,
                )
            }
        }

        // Command input bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(JarvisColors.Background)
                .border(0.5.dp, JarvisColors.Border)
                .padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Icon(
                imageVector = if (speechIn.isListening && !handsFree) Icons.Filled.MicOff else Icons.Filled.Mic,
                contentDescription = "Voice input",
                tint = if (speechIn.isListening && !handsFree) JarvisColors.Cyan else JarvisColors.TextPrimary,
                modifier = Modifier
                    .clickable(onClick = onMicClick)
                    .padding(8.dp)
                    .size(22.dp),
            )
            Icon(
                imageVector = Icons.Filled.Radio,
                contentDescription = "Hands-free loop",
                tint = if (handsFree) JarvisColors.Cyan else JarvisColors.TextMuted,
                modifier = Modifier
                    .clickable(onClick = onToggleLoop)
                    .padding(8.dp)
                    .size(20.dp),
            )
            Box(
                modifier = Modifier
                    .weight(1f)
                    .height(38.dp)
                    .background(JarvisColors.Surface, RoundedCornerShape(2.dp))
                    .border(
                        1.dp,
                        if (input.isNotEmpty()) JarvisColors.Cyan else JarvisColors.Border,
                        RoundedCornerShape(2.dp),
                    )
                    .padding(horizontal = 10.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (input.isEmpty()) {
                    Text(
                        text = if (handsFree) "HANDS-FREE LOOP ACTIVE..." else "COMMAND",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 11.sp,
                        color = JarvisColors.TextMuted,
                    )
                }
                BasicTextField(
                    value = input,
                    onValueChange = { input = it },
                    singleLine = true,
                    textStyle = TextStyle(
                        fontFamily = InterFont,
                        fontSize = 14.sp,
                        color = JarvisColors.TextPrimary,
                    ),
                    cursorBrush = SolidColor(JarvisColors.Cyan),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Icon(
                imageVector = Icons.Filled.ArrowUpward,
                contentDescription = "Send command",
                tint = if (input.isNotBlank() && !state.isBusy) JarvisColors.Cyan else JarvisColors.TextSubtle,
                modifier = Modifier
                    .clickable(enabled = input.isNotBlank() && !state.isBusy) {
                        val toSend = input
                        input = ""
                        onSend(toSend)
                    }
                    .padding(8.dp)
                    .size(22.dp),
            )
            Icon(
                imageVector = if (state.settings.speakReplies) Icons.Filled.VolumeUp else Icons.Filled.VolumeOff,
                contentDescription = "Toggle speech output",
                tint = if (state.settings.speakReplies) JarvisColors.TextPrimary else JarvisColors.TextMuted,
                modifier = Modifier
                    .clickable(onClick = onToggleSpeakReplies)
                    .padding(8.dp)
                    .size(20.dp),
            )
        }
    }
}

@Composable
private fun MessageBubble(msg: CachedMessage) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (msg.fromUser) Arrangement.End else Arrangement.Start,
    ) {
        if (msg.fromUser) {
            Column(
                modifier = Modifier
                    .fillMaxWidth(0.84f)
                    .background(JarvisColors.Surface, RoundedCornerShape(2.dp))
                    .border(1.dp, JarvisColors.Border, RoundedCornerShape(2.dp))
                    .padding(10.dp),
            ) {
                Text(text = msg.text, fontSize = 14.sp, color = JarvisColors.TextPrimary)
                Spacer(Modifier.height(4.dp))
                Text(
                    text = msg.timestamp.take(19).replace("T", " "),
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 9.sp,
                    color = JarvisColors.TextMuted,
                )
            }
        } else {
            Row(modifier = Modifier.fillMaxWidth(0.9f)) {
                Box(
                    modifier = Modifier
                        .width(2.dp)
                        .height(42.dp)
                        .background(JarvisColors.Cyan),
                )
                Column(modifier = Modifier.padding(start = 10.dp, top = 2.dp, bottom = 2.dp)) {
                    Text(text = msg.text, fontSize = 14.sp, color = JarvisColors.TextPrimary)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = buildString {
                            append(msg.timestamp.take(19).replace("T", " "))
                            msg.meta?.let { append(" · ").append(it) }
                        },
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 9.sp,
                        color = JarvisColors.TextMuted,
                    )
                }
            }
        }
    }
}
