package com.jarvis.assistant.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jarvis.assistant.ui.components.HudBadge
import com.jarvis.assistant.ui.components.HudButton
import com.jarvis.assistant.ui.components.HudCard
import com.jarvis.assistant.ui.components.HudSectionTitle
import com.jarvis.assistant.ui.state.JarvisUiState
import com.jarvis.assistant.ui.theme.InterFont
import com.jarvis.assistant.ui.theme.JarvisColors
import com.jarvis.assistant.ui.theme.JetBrainsMonoFont

@Composable
fun MemoryScreen(
    state: JarvisUiState,
    onRefresh: () -> Unit,
    onSaveFact: (String, String) -> Unit,
    onDeleteFact: (String) -> Unit,
    onAddNote: (String) -> Unit,
    onDeleteNote: (Int) -> Unit,
    onDeleteReminder: (Int) -> Unit,
    onDeleteTimer: (Int) -> Unit,
) {
    var factKey by remember { mutableStateOf("") }
    var factVal by remember { mutableStateOf("") }
    var noteText by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(JarvisColors.Background)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                HudSectionTitle("Memory Store")
                HudButton(label = "SYNC", onClick = onRefresh)
            }
        }

        // Add Fact
        item {
            HudCard {
                Text("SAVE FACT", fontFamily = JetBrainsMonoFont, fontSize = 10.sp, color = JarvisColors.Cyan)
                Spacer(Modifier.height(6.dp))
                HudInputField(value = factKey, onValueChange = { factKey = it }, placeholder = "KEY (e.g. user_name)")
                Spacer(Modifier.height(6.dp))
                HudInputField(value = factVal, onValueChange = { factVal = it }, placeholder = "VALUE (e.g. Santhosh)")
                Spacer(Modifier.height(8.dp))
                HudButton(
                    label = "SAVE FACT",
                    onClick = {
                        if (factKey.isNotBlank() && factVal.isNotBlank()) {
                            onSaveFact(factKey.trim(), factVal.trim())
                            factKey = ""
                            factVal = ""
                        }
                    },
                    filled = true,
                )
            }
        }

        // Facts & Preferences
        item { HudSectionTitle("Facts (${state.facts.size}) · Preferences (${state.preferences.size})") }
        items(state.facts + state.preferences, key = { "fact-${it.key}" }) { f ->
            HudCard {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Column(modifier = Modifier.weight(1f)) {
                        HudBadge(f.category, if (f.category == "preference") JarvisColors.Warning else JarvisColors.Cyan)
                        Text("${f.key} = ${f.value}", fontSize = 13.sp, color = JarvisColors.TextPrimary, modifier = Modifier.padding(top = 4.dp))
                    }
                    Text(
                        "DEL",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        color = JarvisColors.Danger,
                        modifier = Modifier.clickable { onDeleteFact(f.key) }.padding(4.dp),
                    )
                }
            }
        }

        // Notes
        item {
            HudCard {
                Text("ADD NOTE", fontFamily = JetBrainsMonoFont, fontSize = 10.sp, color = JarvisColors.Cyan)
                Spacer(Modifier.height(6.dp))
                HudInputField(value = noteText, onValueChange = { noteText = it }, placeholder = "Write a note...")
                Spacer(Modifier.height(8.dp))
                HudButton(
                    label = "SAVE NOTE",
                    onClick = {
                        if (noteText.isNotBlank()) {
                            onAddNote(noteText.trim())
                            noteText = ""
                        }
                    },
                )
            }
        }
        item { HudSectionTitle("Notes (${state.notes.size})") }
        items(state.notes, key = { "note-${it.id}" }) { n ->
            HudCard {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(n.text, fontSize = 13.sp, color = JarvisColors.TextPrimary, modifier = Modifier.weight(1f))
                    Text(
                        "DEL",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        color = JarvisColors.Danger,
                        modifier = Modifier.clickable { onDeleteNote(n.id) }.padding(4.dp),
                    )
                }
            }
        }

        // Reminders
        item { HudSectionTitle("Reminders & Alarms (${state.reminders.size})") }
        items(state.reminders, key = { "rem-${it.id}" }) { r ->
            HudCard {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(r.text, fontSize = 13.sp, color = JarvisColors.TextPrimary)
                        Text(r.whenAt, fontFamily = JetBrainsMonoFont, fontSize = 10.sp, color = JarvisColors.TextMuted)
                    }
                    Text(
                        "DEL",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        color = JarvisColors.Danger,
                        modifier = Modifier.clickable { onDeleteReminder(r.id) }.padding(4.dp),
                    )
                }
            }
        }

        // Timers
        item { HudSectionTitle("Timers (${state.timers.size})") }
        items(state.timers, key = { "tmr-${it.id}" }) { t ->
            HudCard {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("${t.label} (${t.durationSec}s · ${t.status})", fontSize = 13.sp, color = JarvisColors.TextPrimary, modifier = Modifier.weight(1f))
                    Text(
                        "STOP",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        color = JarvisColors.Danger,
                        modifier = Modifier.clickable { onDeleteTimer(t.id) }.padding(4.dp),
                    )
                }
            }
        }
    }
}

@Composable
internal fun HudInputField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .background(JarvisColors.Background, RoundedCornerShape(2.dp))
            .border(1.dp, JarvisColors.BorderStrong, RoundedCornerShape(2.dp))
            .padding(horizontal = 10.dp, vertical = 9.dp),
    ) {
        if (value.isEmpty()) {
            Text(
                text = placeholder,
                fontFamily = JetBrainsMonoFont,
                fontSize = 11.sp,
                color = JarvisColors.TextMuted,
            )
        }
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            singleLine = true,
            textStyle = TextStyle(
                fontFamily = InterFont,
                fontSize = 13.sp,
                color = JarvisColors.TextPrimary,
            ),
            cursorBrush = SolidColor(JarvisColors.Cyan),
            modifier = Modifier.fillMaxWidth(),
        )
    }
}
