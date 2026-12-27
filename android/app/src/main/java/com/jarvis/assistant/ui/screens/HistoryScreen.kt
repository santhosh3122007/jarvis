package com.jarvis.assistant.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jarvis.assistant.ui.components.HudBadge
import com.jarvis.assistant.ui.components.HudButton
import com.jarvis.assistant.ui.components.HudCard
import com.jarvis.assistant.ui.components.HudSectionTitle
import com.jarvis.assistant.ui.state.JarvisUiState
import com.jarvis.assistant.ui.theme.JarvisColors
import com.jarvis.assistant.ui.theme.JetBrainsMonoFont

@Composable
fun HistoryScreen(
    state: JarvisUiState,
    onSync: () -> Unit,
    onClear: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(JarvisColors.Background)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        HudSectionTitle("Conversation History // ${state.settings.conversationId}")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HudButton(label = "SYNC SERVER", onClick = onSync)
            HudButton(label = "CLEAR", onClick = onClear, accent = JarvisColors.Danger)
        }

        if (state.messages.isEmpty()) {
            HudCard {
                Text(
                    text = "No conversation turns recorded yet.",
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 11.sp,
                    color = JarvisColors.TextMuted,
                )
            }
        } else {
            LazyColumn(
                modifier = Modifier.weight(1f).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(state.messages.reversed(), key = { it.id }) { msg ->
                    HudCard(borderColor = if (msg.fromUser) JarvisColors.Border else JarvisColors.Cyan.copy(alpha = 0.5f)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            HudBadge(
                                label = if (msg.fromUser) "USER" else "JARVIS",
                                color = if (msg.fromUser) JarvisColors.TextMuted else JarvisColors.Cyan,
                            )
                            Text(
                                text = msg.timestamp.take(19).replace("T", " "),
                                fontFamily = JetBrainsMonoFont,
                                fontSize = 9.sp,
                                color = JarvisColors.TextMuted,
                            )
                        }
                        Text(
                            text = msg.text,
                            fontSize = 13.sp,
                            color = JarvisColors.TextPrimary,
                            modifier = Modifier.padding(top = 6.dp),
                        )
                    }
                }
            }
        }
    }
}
