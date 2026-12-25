package com.placejobs.alert.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Smartphone
import androidx.compose.material.icons.filled.Work
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.placejobs.alert.data.PrefsStore
import com.placejobs.alert.model.ALL_CATEGORIES
import com.placejobs.alert.model.JobScanPayload
import com.placejobs.alert.model.PlaceResult
import com.placejobs.alert.model.SavedAlert
import com.placejobs.alert.network.BackendApiClient
import com.placejobs.alert.notify.JobAlertNotifier
import com.placejobs.alert.service.LocationScanService
import kotlinx.coroutines.launch
import java.util.UUID

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        JobAlertNotifier.ensureChannels(this)
        val initialTab = if (intent?.getStringExtra("open_tab") == "alerts") 1 else 0
        setContent {
            MaterialTheme(colorScheme = darkColorScheme()) {
                PlaceJobsApp(initialTab = initialTab)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PlaceJobsApp(initialTab: Int) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val store = remember { PrefsStore(context) }
    val api = remember { BackendApiClient() }
    val fusedClient = remember { LocationServices.getFusedLocationProviderClient(context) }

    var selectedTab by remember { mutableIntStateOf(initialTab) }
    var settings by remember { mutableStateOf(store.loadSettings()) }
    var alerts by remember { mutableStateOf(store.loadAlerts()) }
    var nearbyPlaces by remember { mutableStateOf<List<PlaceResult>>(emptyList()) }
    var selectedPlace by remember { mutableStateOf<PlaceResult?>(null) }
    var currentJobs by remember { mutableStateOf<JobScanPayload?>(null) }
    var isScanning by remember { mutableStateOf(false) }
    var statusMessage by remember { mutableStateOf<String?>(null) }

    val fgPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { result ->
        val granted = result[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            result[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        statusMessage = if (granted) {
            "Location & notification permissions granted."
        } else {
            "Location permission is needed to scan nearby establishments."
        }
    }

    val bgPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        statusMessage = if (granted) {
            "Background location enabled (Allow all the time)."
        } else {
            "Set Location to 'Allow all the time' in Android Settings for locked-screen alerts."
        }
    }

    fun openUrl(url: String) {
        if (url.isBlank()) return
        runCatching {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        }
    }

    fun dialPhone(phone: String) {
        if (phone.isBlank()) return
        runCatching {
            context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:${phone.replace(" ", "")}")))
        }
    }

    fun sendEmail(email: String, placeName: String) {
        if (email.isBlank()) return
        runCatching {
            val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:$email")).apply {
                putExtra(Intent.EXTRA_SUBJECT, "Job Inquiry — $placeName")
            }
            context.startActivity(intent)
        }
    }

    fun toggleMonitoring(enable: Boolean) {
        if (enable && !hasForegroundLocation(context)) {
            val perms = buildList {
                add(Manifest.permission.ACCESS_FINE_LOCATION)
                add(Manifest.permission.ACCESS_COARSE_LOCATION)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    add(Manifest.permission.POST_NOTIFICATIONS)
                }
            }.toTypedArray()
            fgPermLauncher.launch(perms)
            return
        }
        val svc = Intent(context, LocationScanService::class.java).apply {
            action = if (enable) LocationScanService.ACTION_START else LocationScanService.ACTION_STOP
        }
        if (enable) {
            ContextCompat.startForegroundService(context, svc)
        } else {
            context.startService(svc)
        }
        settings = settings.copy(monitoringEnabled = enable)
        store.saveSettings(settings)
        statusMessage = if (enable) "Background pass-by alerts started." else "Background pass-by alerts paused."
    }

    fun scanNow() {
        if (!hasForegroundLocation(context)) {
            val perms = buildList {
                add(Manifest.permission.ACCESS_FINE_LOCATION)
                add(Manifest.permission.ACCESS_COARSE_LOCATION)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    add(Manifest.permission.POST_NOTIFICATIONS)
                }
            }.toTypedArray()
            fgPermLauncher.launch(perms)
            return
        }
        isScanning = true
        statusMessage = "Reading GPS & scanning nearby places..."
        fusedClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, null)
            .addOnSuccessListener { loc ->
                if (loc == null) {
                    isScanning = false
                    statusMessage = "Could not acquire GPS fix. Ensure Location/GPS is turned ON."
                    return@addOnSuccessListener
                }
                scope.launch {
                    val res = api.scanLocation(
                        latitude = loc.latitude,
                        longitude = loc.longitude,
                        settings = settings,
                        mutedPlaceIds = emptySet()
                    )
                    isScanning = false
                    res.onSuccess { data ->
                        nearbyPlaces = data.places
                        selectedPlace = data.primaryPlace ?: data.places.firstOrNull()
                        currentJobs = data.jobs
                        val p = selectedPlace
                        val j = data.jobs
                        if (p != null && j != null) {
                            if (j.livePostings.isNotEmpty()) {
                                JobAlertNotifier.postJobAlertNotification(context, p, j)
                                statusMessage = "Found ${j.livePostings.size} verified live job(s) at ${p.name}."
                            } else {
                                statusMessage = "Found ${data.places.size} verified places near you. No live postings detected on ${p.name}'s website yet."
                            }
                        } else {
                            statusMessage = "No verified major establishments found within ${settings.radiusMeters} m."
                        }
                    }.onFailure { err ->
                        statusMessage = err.message ?: "Scan failed."
                    }
                }
            }
            .addOnFailureListener {
                isScanning = false
                statusMessage = "Location lookup failed: ${it.message}"
            }
    }

    Scaffold(
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    icon = { Icon(Icons.Default.LocationOn, contentDescription = "Radar") },
                    label = { Text("Radar") }
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = {
                        alerts = store.loadAlerts()
                        selectedTab = 1
                    },
                    icon = { Icon(Icons.Default.Work, contentDescription = "Alerts") },
                    label = { Text("Alerts (${alerts.size})") }
                )
                NavigationBarItem(
                    selected = selectedTab == 2,
                    onClick = { selectedTab = 2 },
                    icon = { Icon(Icons.Default.Settings, contentDescription = "Filters") },
                    label = { Text("Filters") }
                )
                NavigationBarItem(
                    selected = selectedTab == 3,
                    onClick = { selectedTab = 3 },
                    icon = { Icon(Icons.Default.Smartphone, contentDescription = "Setup") },
                    label = { Text("Setup") }
                )
            }
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (statusMessage != null) {
                item {
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                        Text(
                            text = statusMessage.orEmpty(),
                            modifier = Modifier.padding(12.dp),
                            style = MaterialTheme.typography.bodyMedium
                        )
                    }
                }
            }

            when (selectedTab) {
                0 -> {
                    item {
                        Text("PlaceJobs Alert", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                        Text(
                            "Live location job alerts for malls, hospitals & government offices",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }

                    item {
                        Card(modifier = Modifier.fillMaxWidth()) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(14.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("Automatic Pass-By Alerts", fontWeight = FontWeight.SemiBold)
                                    Text(
                                        "Scans when stopped >= ${settings.dwellMinutes} min within ${settings.radiusMeters} m",
                                        style = MaterialTheme.typography.bodySmall
                                    )
                                }
                                Switch(
                                    checked = settings.monitoringEnabled,
                                    onCheckedChange = { toggleMonitoring(it) }
                                )
                            }
                        }
                    }

                    item {
                        Button(
                            onClick = { scanNow() },
                            enabled = !isScanning,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            if (isScanning) {
                                CircularProgressIndicator(modifier = Modifier.height(18.dp))
                            } else {
                                Icon(Icons.Default.LocationOn, contentDescription = null)
                                Spacer(Modifier.padding(4.dp))
                                Text("Scan My Live Location Now")
                            }
                        }
                    }

                    if (nearbyPlaces.isNotEmpty()) {
                        item {
                            Text("Nearby Places (${nearbyPlaces.size})", fontWeight = FontWeight.SemiBold)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                nearbyPlaces.forEach { place ->
                                    FilterChip(
                                        selected = selectedPlace?.placeId == place.placeId,
                                        onClick = {
                                            selectedPlace = place
                                            scope.launch {
                                                isScanning = true
                                                api.scanJobsForPlace(place, settings)
                                                    .onSuccess { currentJobs = it }
                                                    .onFailure { statusMessage = it.message }
                                                isScanning = false
                                            }
                                        },
                                        label = { Text("${place.name} (${place.category})") }
                                    )
                                }
                            }
                        }
                    }

                    selectedPlace?.let { place ->
                        item {
                            Card(modifier = Modifier.fillMaxWidth()) {
                                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text(place.category, style = MaterialTheme.typography.labelMedium)
                                    Text(place.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                                    if (place.formattedAddress.isNotBlank()) {
                                        Text(place.formattedAddress, style = MaterialTheme.typography.bodySmall)
                                    }
                                    val phone = currentJobs?.contact?.phone?.ifBlank { place.contact.phone } ?: place.contact.phone
                                    val email = currentJobs?.contact?.email.orEmpty()
                                    val web = currentJobs?.contact?.careersUrl?.ifBlank { place.contact.websiteUri }
                                        ?: place.contact.websiteUri

                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        if (phone.isNotBlank()) {
                                            OutlinedButton(onClick = { dialPhone(phone) }) {
                                                Icon(Icons.Default.Call, contentDescription = null)
                                                Spacer(Modifier.padding(3.dp))
                                                Text(phone)
                                            }
                                        }
                                        if (email.isNotBlank()) {
                                            OutlinedButton(onClick = { sendEmail(email, place.name) }) {
                                                Icon(Icons.Default.Email, contentDescription = null)
                                                Spacer(Modifier.padding(3.dp))
                                                Text(email)
                                            }
                                        }
                                        if (web.isNotBlank()) {
                                            OutlinedButton(onClick = { openUrl(web) }) {
                                                Icon(Icons.Default.Public, contentDescription = null)
                                                Spacer(Modifier.padding(3.dp))
                                                Text("Official Site")
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    currentJobs?.let { jobs ->
                        if (jobs.livePostings.isNotEmpty()) {
                            item { Text("Live Postings (Last 30 Days)", fontWeight = FontWeight.Bold) }
                            items(jobs.livePostings) { post ->
                                Card(modifier = Modifier.fillMaxWidth()) {
                                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text(post.source, style = MaterialTheme.typography.labelSmall)
                                        Text(post.title, fontWeight = FontWeight.SemiBold)
                                        if (post.snippet.isNotBlank()) {
                                            Text(post.snippet, style = MaterialTheme.typography.bodySmall)
                                        }
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            Button(onClick = { openUrl(post.url) }) { Text("Apply / Open") }
                                            OutlinedButton(onClick = {
                                                val p = selectedPlace ?: return@OutlinedButton
                                                store.upsertAlerts(
                                                    listOf(
                                                        SavedAlert(
                                                            id = UUID.randomUUID().toString(),
                                                            placeId = p.placeId,
                                                            placeName = p.name,
                                                            category = p.category,
                                                            city = p.city,
                                                            title = post.title,
                                                            source = post.source,
                                                            url = post.url,
                                                            matchType = "live_posting",
                                                            contactPhone = jobs.contact.phone.ifBlank { p.contact.phone },
                                                            contactEmail = jobs.contact.email,
                                                            websiteUri = jobs.contact.careersUrl.ifBlank { p.contact.websiteUri },
                                                            status = "saved",
                                                            createdAtMs = System.currentTimeMillis()
                                                        )
                                                    )
                                                )
                                                alerts = store.loadAlerts()
                                                statusMessage = "Saved posting to Alerts."
                                            }) { Text("Save") }
                                        }
                                    }
                                }
                            }
                        }

                        item { Text("30-Day Job Portal Alerts (${jobs.portalLinks.size})", fontWeight = FontWeight.Bold) }
                        items(jobs.portalLinks) { link ->
                            Card(modifier = Modifier.fillMaxWidth()) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(link.source, style = MaterialTheme.typography.labelSmall)
                                        Text(link.title, fontWeight = FontWeight.Medium)
                                    }
                                    Button(onClick = { openUrl(link.url) }) { Text("Open") }
                                }
                            }
                        }
                    }
                }

                1 -> {
                    item {
                        Text("Saved & Pass-By Alerts (30 Days)", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    }
                    if (alerts.isEmpty()) {
                        item { Text("No alerts yet. Scan a place or enable pass-by alerts.") }
                    } else {
                        items(alerts, key = { it.id }) { alert ->
                            Card(modifier = Modifier.fillMaxWidth()) {
                                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text("${alert.category} · ${alert.source} · [${alert.status}]", style = MaterialTheme.typography.labelSmall)
                                    Text(alert.title, fontWeight = FontWeight.SemiBold)
                                    Text("${alert.placeName} ${if (alert.city.isNotBlank()) "• ${alert.city}" else ""}", style = MaterialTheme.typography.bodySmall)
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Button(onClick = { openUrl(alert.url) }) { Text("Open") }
                                        if (alert.contactPhone.isNotBlank()) {
                                            OutlinedButton(onClick = { dialPhone(alert.contactPhone) }) { Text("Call") }
                                        }
                                        OutlinedButton(onClick = {
                                            store.updateAlertStatus(alert.id, "applied")
                                            alerts = store.loadAlerts()
                                        }) { Text("Applied") }
                                        OutlinedButton(onClick = {
                                            store.updateAlertStatus(alert.id, "dismissed")
                                            alerts = store.loadAlerts()
                                        }) { Text("Dismiss") }
                                    }
                                }
                            }
                        }
                    }
                }

                2 -> {
                    item {
                        Text("Scan Filters & Server", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(8.dp))
                        OutlinedTextField(
                            value = settings.backendUrl,
                            onValueChange = { settings = settings.copy(backendUrl = it) },
                            label = { Text("Live Backend HTTPS URL") },
                            modifier = Modifier.fillMaxWidth()
                        )
                        Spacer(Modifier.height(8.dp))
                        OutlinedTextField(
                            value = settings.keywords,
                            onValueChange = { settings = settings.copy(keywords = it) },
                            label = { Text("Keywords (blank = all job types)") },
                            modifier = Modifier.fillMaxWidth()
                        )
                        Spacer(Modifier.height(10.dp))
                        Text("Portal Region", fontWeight = FontWeight.SemiBold)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf("both" to "India + Gulf", "india" to "India", "gulf" to "Gulf").forEach { (k, label) ->
                                FilterChip(
                                    selected = settings.regionMode == k,
                                    onClick = { settings = settings.copy(regionMode = k) },
                                    label = { Text(label) }
                                )
                            }
                        }
                        Spacer(Modifier.height(10.dp))
                        Text("Enabled Establishment Types", fontWeight = FontWeight.SemiBold)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            ALL_CATEGORIES.forEach { cat ->
                                val selected = cat in settings.categories
                                FilterChip(
                                    selected = selected,
                                    onClick = {
                                        val next = if (selected) settings.categories - cat else settings.categories + cat
                                        if (next.isNotEmpty()) settings = settings.copy(categories = next)
                                    },
                                    label = { Text(cat) }
                                )
                            }
                        }
                        Spacer(Modifier.height(12.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = {
                                store.saveSettings(settings)
                                statusMessage = "Settings saved."
                            }) { Text("Save Filters") }
                            OutlinedButton(onClick = {
                                store.clearAllCooldowns()
                                statusMessage = "Place cooldowns cleared."
                            }) { Text("Reset Cooldowns") }
                        }
                    }
                }

                3 -> {
                    item {
                        Text("Phone Permissions & HyperOS Setup", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.height(8.dp))
                        Button(
                            onClick = {
                                val perms = buildList {
                                    add(Manifest.permission.ACCESS_FINE_LOCATION)
                                    add(Manifest.permission.ACCESS_COARSE_LOCATION)
                                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                        add(Manifest.permission.POST_NOTIFICATIONS)
                                    }
                                }.toTypedArray()
                                fgPermLauncher.launch(perms)
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Icon(Icons.Default.Notifications, contentDescription = null)
                            Spacer(Modifier.padding(4.dp))
                            Text("1. Grant Location & Notification Permissions")
                        }
                        Spacer(Modifier.height(8.dp))
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            OutlinedButton(
                                onClick = { bgPermLauncher.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION) },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("2. Enable Background Location (Allow All the Time)")
                            }
                        }
                        Spacer(Modifier.height(12.dp))
                        Card(modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("Xiaomi / HyperOS Background Checklist", fontWeight = FontWeight.Bold)
                                Text("1. Settings -> Apps -> PlaceJobs Alert -> Permissions -> Location -> Allow all the time")
                                Text("2. Settings -> Apps -> PlaceJobs Alert -> Autostart ON")
                                Text("3. Battery saver -> PlaceJobs Alert -> No restrictions")
                                Text("4. Notifications -> Allow lock-screen & high-priority alerts")
                                Text("5. Recent apps -> Long-press PlaceJobs Alert -> Lock (optional)")
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun hasForegroundLocation(context: Context): Boolean {
    return ContextCompat.checkSelfPermission(
        context,
        Manifest.permission.ACCESS_FINE_LOCATION
    ) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
}
