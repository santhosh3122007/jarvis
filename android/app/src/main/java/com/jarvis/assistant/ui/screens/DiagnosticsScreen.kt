package com.jarvis.assistant.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jarvis.assistant.core.SafeLogEntry
import com.jarvis.assistant.ui.components.HudBadge
import com.jarvis.assistant.ui.components.HudButton
import com.jarvis.assistant.ui.components.HudCard
import com.jarvis.assistant.ui.components.HudSectionTitle
import com.jarvis.assistant.ui.state.JarvisUiState
import com.jarvis.assistant.ui.theme.JarvisColors
import com.jarvis.assistant.ui.theme.JetBrainsMonoFont
import com.jarvis.assistant.wakeword.WakeWordStatus

@Composable
fun DiagnosticsScreen(
    state: JarvisUiState,
    wakeWord: WakeWordStatus,
    safeLogs: List<SafeLogEntry>,
    onRefresh: () -> Unit,
) {
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(JarvisColors.Background)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                HudSectionTitle("System Diagnostics")
                HudButton("REFRESH", onClick = onRefresh)
            }
            HudCard(borderColor = if (state.backendOnline) JarvisColors.Cyan else JarvisColors.Danger) {
                Text(
                    "BACKEND: ${if (state.backendOnline) "ONLINE" else "OFFLINE"}",
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 11.sp,
                    color = if (state.backendOnline) JarvisColors.Cyan else JarvisColors.Danger,
                )
                state.backendHealth?.let { h ->
                    Text(
                        "APP=${h.app} · TOOLS=${h.toolsCount} · LLM_ENABLED=${h.llmEnabled} · MODEL_LOADED=${h.modelLoaded}",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        color = JarvisColors.TextMuted,
                    )
                }
                state.backendMessage?.let {
                    Spacer(Modifier.height(4.dp))
                    Text(it, fontSize = 11.sp, color = JarvisColors.Warning)
                }
            }
        }

        item {
            HudCard {
                Text("WAKE-WORD TELEMETRY", fontFamily = JetBrainsMonoFont, fontSize = 10.sp, color = JarvisColors.Cyan)
                Text(
                    "RUNNING=${wakeWord.running} · KWS_MODEL=${wakeWord.neuralModelLoaded} · CLOUD_STREAM=${wakeWord.cloudAudioStreaming} · DETECTIONS=${wakeWord.detectionsCount}",
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 10.sp,
                    color = JarvisColors.TextMuted,
                )
                wakeWord.lastError?.let { Text(it, fontSize = 11.sp, color = JarvisColors.Danger) }
            }
        }

        item { HudSectionTitle("Recent Backend Tasks (${state.tasks.size})") }
        items(state.tasks.take(8), key = { "task-${it.id}" }) { t ->
            HudCard {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(t.inputMessage.take(40), fontSize = 12.sp, color = JarvisColors.TextPrimary, modifier = Modifier.weight(1f))
                    HudBadge(t.status, if (t.status == "completed") JarvisColors.Cyan else JarvisColors.Warning)
                }
                Text("steps=${t.steps.size} · intent=${t.intent} · source=${t.source}", fontFamily = JetBrainsMonoFont, fontSize = 9.sp, color = JarvisColors.TextMuted)
            }
        }

        item { HudSectionTitle("Audit Log (${state.auditEntries.size})") }
        items(state.auditEntries.take(12), key = { "audit-${it.id}" }) { a ->
            Text(
                "[${a.outcome.uppercase()}] ${a.event} ${a.toolName ?: ""} — ${a.detail ?: ""}",
                fontFamily = JetBrainsMonoFont,
                fontSize = 9.sp,
                color = JarvisColors.TextMuted,
            )
        }

        item { HudSectionTitle("Local Safe Logs (Redacted)") }
        items(safeLogs.take(25)) { entry ->
            Text(
                "${entry.level} ${entry.tag}: ${entry.message}",
                fontFamily = JetBrainsMonoFont,
                fontSize = 9.sp,
                color = if (entry.level == "ERROR") JarvisColors.Danger else JarvisColors.TextSubtle,
            )
        }
    }
}
