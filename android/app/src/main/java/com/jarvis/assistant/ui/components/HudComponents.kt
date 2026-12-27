package com.jarvis.assistant.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.jarvis.assistant.ui.state.PendingConfirmationUi
import com.jarvis.assistant.ui.theme.JarvisColors
import com.jarvis.assistant.ui.theme.JetBrainsMonoFont

@Composable
fun HudCard(
    modifier: Modifier = Modifier,
    borderColor: Color = JarvisColors.Border,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(JarvisColors.Surface, RoundedCornerShape(2.dp))
            .border(1.dp, borderColor, RoundedCornerShape(2.dp))
            .padding(12.dp),
        content = content,
    )
}

@Composable
fun HudSectionTitle(title: String, modifier: Modifier = Modifier) {
    Text(
        text = title.uppercase(),
        fontFamily = JetBrainsMonoFont,
        fontSize = 11.sp,
        letterSpacing = 1.4.sp,
        color = JarvisColors.Cyan,
        modifier = modifier.padding(vertical = 4.dp),
    )
}

@Composable
fun HudBadge(label: String, color: Color = JarvisColors.Cyan) {
    Box(
        modifier = Modifier
            .border(1.dp, color, RoundedCornerShape(2.dp))
            .padding(horizontal = 6.dp, vertical = 2.dp),
    ) {
        Text(
            text = label.uppercase(),
            fontFamily = JetBrainsMonoFont,
            fontSize = 9.sp,
            letterSpacing = 0.8.sp,
            color = color,
        )
    }
}

@Composable
fun HudButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    accent: Color = JarvisColors.Cyan,
    filled: Boolean = false,
) {
    val bg = if (filled) accent.copy(alpha = 0.14f) else JarvisColors.Background
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .background(bg, RoundedCornerShape(2.dp))
            .border(1.dp, accent, RoundedCornerShape(2.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        Text(
            text = label.uppercase(),
            fontFamily = JetBrainsMonoFont,
            fontSize = 10.sp,
            letterSpacing = 1.sp,
            color = accent,
        )
    }
}

@Composable
fun StatusDot(active: Boolean, color: Color = JarvisColors.Cyan) {
    Box(
        modifier = Modifier
            .size(7.dp)
            .background(if (active) color else JarvisColors.BorderStrong, CircleShape),
    )
}

@Composable
fun ConfirmationModal(
    confirmation: PendingConfirmationUi,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
) {
    Dialog(onDismissRequest = onCancel) {
        Surface(
            color = JarvisColors.Surface,
            shape = RoundedCornerShape(2.dp),
            border = BorderStroke(1.dp, JarvisColors.Cyan),
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = "CONFIRM ACTION // ${confirmation.step.toolName.uppercase()}",
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 11.sp,
                    letterSpacing = 1.sp,
                    color = JarvisColors.Cyan,
                )
                Text(
                    text = confirmation.prompt,
                    fontSize = 14.sp,
                    color = JarvisColors.TextPrimary,
                )
                if (confirmation.step.args.isNotEmpty()) {
                    HudCard(borderColor = JarvisColors.BorderStrong) {
                        confirmation.step.args.entries.forEach { (k, v) ->
                            Text(
                                text = "$k: $v",
                                fontFamily = JetBrainsMonoFont,
                                fontSize = 11.sp,
                                color = JarvisColors.TextMuted,
                            )
                        }
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                ) {
                    HudButton(label = "CANCEL", onClick = onCancel, accent = JarvisColors.TextMuted)
                    HudButton(label = "CONFIRM", onClick = onConfirm, accent = JarvisColors.Cyan, filled = true)
                }
            }
        }
    }
}
