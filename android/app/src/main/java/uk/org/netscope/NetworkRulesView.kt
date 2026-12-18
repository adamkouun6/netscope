package uk.org.netscope
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch

@Composable
internal fun NetworkRulesView(isEn: Boolean, snap: Snapshot) {
    val context = LocalContext.current
    val palette = LocalNetScopePalette.current
    val fieldColors = networkFieldColors()
    var newBlockDomain by rememberSaveable { mutableStateOf("") }
    val domainRules by DomainRules.state.collectAsStateWithLifecycle()
    var remove by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    remove?.let { (entry, country) ->
        val scope = entry.substringBefore('|')
        val who = if (scope == "*") (if (isEn) "all monitored apps" else "усіх програм під наглядом") else scope
        val target = entry.substringAfter('|')
        ConfirmChange(if (isEn) "Remove $target block for $who?" else "Зняти блокування $target для $who?", isEn, { remove = null }) {
            if (country) DomainRules.unblockCountry(context, entry) else DomainRules.unblockDomain(context, entry)
            remove = null
        }
    }
    GlassCard(radius = 16.dp, padding = 16.dp) {
        Text(
            if (isEn) "Domain & Country Blocks (${domainRules.totalCount})"
            else "Блокування доменів і країн (${domainRules.totalCount})",
            fontSize = 16.sp,
            fontWeight = FontWeight.SemiBold
        )
        Text(
            if (isEn) "Applies to monitored apps. You can also block any domain or country directly from the Journal."
            else "Діє для програм під моніторингом. Також можна заблокувати будь-який домен чи країну прямо з Журналу.",
            color = palette.muted,
            fontSize = 12.sp
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value = newBlockDomain,
                onValueChange = { newBlockDomain = it },
                singleLine = true,
                modifier = Modifier.weight(1f),
                placeholder = { Text("tracker.example.com", color = palette.muted, fontSize = 12.sp) },
                shape = RoundedCornerShape(12.dp),
                colors = fieldColors
            )
            GlassActionButton(
                text = if (isEn) "Block" else "Блок",
                enabled = newBlockDomain.isNotBlank(),
                onClick = {
                    if (DomainRules.blockDomain(context, newBlockDomain, "*")) {
                        newBlockDomain = ""
                        Toast.makeText(context, if (isEn) "Domain blocked" else "Домен заблоковано", Toast.LENGTH_SHORT).show()
                    } else {
                        Toast.makeText(context, if (isEn) "Invalid domain" else "Некоректний домен", Toast.LENGTH_SHORT).show()
                    }
                }
            )
        }
        for (entry in domainRules.blockedDomains.sorted()) {
            val parts = entry.split('|', limit = 2)
            val scopeLbl = if (parts[0] == "*") (if (isEn) "All monitored" else "Усі програми під наглядом") else (snap.apps.find { it.pkg == parts[0] }?.name ?: parts[0])
            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(parts.getOrElse(1) { entry }, color = palette.warn, fontFamily = FontFamily.Monospace, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(scopeLbl, color = palette.muted, fontSize = 12.sp)
                }
                Text(
                    "×",
                    color = palette.muted,
                    fontSize = 16.sp,
                    modifier = Modifier.clickable { remove = entry to false }.padding(horizontal = 8.dp)
                )
            }
        }
        for (entry in domainRules.blockedCountries.sorted()) {
            val parts = entry.split('|', limit = 2)
            val cc = parts.getOrElse(1) { entry }
            val scopeLbl = if (parts[0] == "*") (if (isEn) "All monitored" else "Усі програми під наглядом") else (snap.apps.find { it.pkg == parts[0] }?.name ?: parts[0])
            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("${countryName(cc, isEn)} ($cc)", color = palette.warn, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    Text(scopeLbl, color = palette.muted, fontSize = 12.sp)
                }
                Text(
                    "×",
                    color = palette.muted,
                    fontSize = 16.sp,
                    modifier = Modifier.clickable { remove = entry to true }.padding(horizontal = 8.dp)
                )
            }
        }
    }
}
