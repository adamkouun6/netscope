package uk.org.netscope

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.DateFormat
import java.util.Date

@Composable
internal fun ExplanationView(event: BehaviorAlert, appName: String, en: Boolean, demo: Boolean = false, back: () -> Unit) {
    val palette = LocalNetScopePalette.current
    AlertDialog(
        onDismissRequest = back,
        containerColor = palette.panelTop,
        title = { Text(if (en) "Why did activity rise?" else "Чому зросла активність?") },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(appName, fontWeight = FontWeight.SemiBold)
                val stamp = if (demo) "" else DateFormat.getDateTimeInstance(DateFormat.SHORT,
                    DateFormat.SHORT).format(Date(event.time)) + " • "
                Text("$stamp${event.key.link.displayName(en)} • ${if (en) "5 min" else "5 хв"}",
                    fontSize = 12.sp, color = palette.muted)
                ChangeDetails(event.changes, en)
                HorizontalDivider(color = palette.panelBorder)
                Text(event.explanationInput(en).detail(), fontSize = 15.sp, lineHeight = 21.sp)
                Text(if (en) "Possible explanation only. Traffic counts cannot identify the contents of a transfer. Firewall rules stay unchanged."
                    else "Це припущення. За лічильниками неможливо визначити вміст передачі. Правила фаєрвола залишаються без змін.",
                    fontSize = 12.sp, color = palette.muted)
            }
        },
        confirmButton = {
            TextButton(onClick = back) {
                Text(if (demo) (if (en) "Close" else "Закрити") else (if (en) "Back to alerts" else "До сповіщень"))
            }
        }
    )
}
