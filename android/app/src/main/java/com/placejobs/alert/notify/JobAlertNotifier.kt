package com.placejobs.alert.notify

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import com.placejobs.alert.model.JobScanPayload
import com.placejobs.alert.model.PlaceResult
import com.placejobs.alert.service.LocationScanService
import com.placejobs.alert.ui.MainActivity

object JobAlertNotifier {
    const val CHANNEL_ALERTS = "placejobs_job_alerts"
    const val CHANNEL_SERVICE = "placejobs_service_status"
    const val SERVICE_NOTIFICATION_ID = 1001

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ALERTS,
                "Nearby Job Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Job postings and contact details for malls, hospitals & offices you visit"
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(
                CHANNEL_SERVICE,
                "Pass-By Location Scanner",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Shows when PlaceJobs Alert is watching for nearby workplaces"
            }
        )
    }

    fun buildServiceNotification(context: Context, statusText: String): Notification {
        ensureChannels(context)
        val openIntent = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val stopIntent = PendingIntent.getService(
            context,
            1,
            Intent(context, LocationScanService::class.java).apply {
                action = LocationScanService.ACTION_STOP
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        return NotificationCompat.Builder(context, CHANNEL_SERVICE)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("PlaceJobs Alert active")
            .setContentText(statusText)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .addAction(android.R.drawable.ic_media_pause, "Pause", stopIntent)
            .build()
    }

    fun postJobAlertNotification(
        context: Context,
        place: PlaceResult,
        jobs: JobScanPayload
    ) {
        ensureChannels(context)
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val openAppIntent = PendingIntent.getActivity(
            context,
            place.placeId.hashCode(),
            Intent(context, MainActivity::class.java).apply {
                putExtra("open_tab", "alerts")
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val liveCount = jobs.livePostings.size
        val title = if (liveCount > 0) {
            "${place.name} — $liveCount live job${if (liveCount > 1) "s" else ""}"
        } else {
            "${place.name} (${place.category}) — Job alerts ready"
        }

        val phone = jobs.contact.phone.ifBlank { place.contact.phone }
        val email = jobs.contact.email
        val lines = buildList {
            if (liveCount > 0) {
                add("Live posting: ${jobs.livePostings.first().title} (${jobs.livePostings.first().source})")
            } else {
                add("${jobs.portalLinks.size} 30-day job links across India & Gulf portals")
            }
            if (phone.isNotBlank()) add("Phone: $phone")
            if (email.isNotBlank()) add("Email: $email")
            if (place.formattedAddress.isNotBlank()) add(place.formattedAddress)
        }
        val body = lines.joinToString("\n")

        val builder = NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(lines.firstOrNull().orEmpty())
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openAppIntent)

        val primaryUrl = jobs.livePostings.firstOrNull()?.url ?: jobs.portalLinks.firstOrNull()?.url
        if (!primaryUrl.isNullOrBlank()) {
            val viewIntent = PendingIntent.getActivity(
                context,
                (place.placeId + "_open").hashCode(),
                Intent(Intent.ACTION_VIEW, Uri.parse(primaryUrl)),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            builder.addAction(android.R.drawable.ic_menu_view, "Open Jobs", viewIntent)
        }

        if (phone.isNotBlank()) {
            val dialIntent = PendingIntent.getActivity(
                context,
                (place.placeId + "_call").hashCode(),
                Intent(Intent.ACTION_DIAL, Uri.parse("tel:${phone.replace(" ", "")}")),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            builder.addAction(android.R.drawable.ic_menu_call, "Call", dialIntent)
        }

        nm.notify(place.placeId.hashCode(), builder.build())
    }
}
