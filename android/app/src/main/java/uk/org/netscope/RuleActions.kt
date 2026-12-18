package uk.org.netscope

import androidx.compose.material3.*
import androidx.compose.runtime.*

internal fun undoDelta(before: Map<String, Rule>, after: Map<String, Rule>, current: Map<String, Rule>): Map<String, Rule> =
    (before.keys + after.keys).filter { before[it] != after[it] && current[it] == after[it] }
        .associateWith { before[it] ?: Rule(after.getValue(it).uid, 0) }

@Composable
internal fun BatchMenu(count: Int, en: Boolean, select: (String, Int, Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Button(onClick = { open = true }, enabled = count > 0) {
        Text(if (en) "Actions ($count)" else "Дії ($count)")
    }
    DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
        listOf(
            Triple(if (en) "Block Wi-Fi" else "Заблокувати Wi-Fi", 1, 0),
            Triple(if (en) "Allow Wi-Fi" else "Дозволити Wi-Fi", 0, 1),
            Triple(if (en) "Block mobile data" else "Заблокувати мобільні дані", 2, 0),
            Triple(if (en) "Allow mobile data" else "Дозволити мобільні дані", 0, 2),
            Triple(if (en) "Block both networks" else "Заблокувати обидві мережі", 3, 0),
            Triple(if (en) "Allow both networks" else "Дозволити обидві мережі", 0, 3),
            Triple(if (en) "Monitor" else "Увімкнути моніторинг", 4, 0),
            Triple(if (en) "Stop monitoring" else "Вимкнути моніторинг", 0, 4),
            Triple(if (en) "Reset selected rules" else "Скинути вибрані правила", 0, 15)
        ).filter { it.second != 4 || NativeStack.available }.forEach { (label, add, clear) ->
            DropdownMenuItem(text = { Text(label) }, onClick = { open = false; select(label, add, clear) })
        }
    }
}

@Composable
internal fun ConfirmChange(title: String, en: Boolean, dismiss: () -> Unit, apply: () -> Unit) {
    AlertDialog(onDismissRequest = dismiss, text = { Text(title) },
        confirmButton = { TextButton(onClick = apply) { Text(if (en) "Confirm" else "Підтвердити", color = LocalNetScopePalette.current.warn) } },
        dismissButton = { TextButton(onClick = dismiss) { Text(if (en) "Cancel" else "Скасувати") } })
}

data class RuleUndo(val before: Map<String, Rule>, val after: Map<String, Rule>, val installs: Map<String, Long>)

@Composable
internal fun AppSorting(index: Int, en: Boolean, choose: (Int) -> Unit) {
    val labels = if (en) listOf("Traffic", "Name", "Blocked first", "Monitored first")
        else listOf("За трафіком", "За назвою", "Спочатку заблоковані", "Спочатку з моніторингом")
    var open by remember { mutableStateOf(false) }
    androidx.compose.foundation.layout.Box {
        TextButton(onClick = { open = true }) { Text(labels[index] + " ▾") }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            labels.forEachIndexed { i, label ->
                DropdownMenuItem(text = { Text(label) }, onClick = { choose(i); open = false })
            }
        }
    }
}
