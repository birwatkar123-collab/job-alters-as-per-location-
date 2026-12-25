package com.placejobs.alert.model

val ALL_CATEGORIES = listOf(
    "Mall",
    "Hospital",
    "Government office",
    "Rehab centre",
    "Corporate office",
    "Coffee shop",
    "Hotel",
    "School/University",
    "Clinic"
)

data class ContactInfo(
    val phone: String = "",
    val email: String = "",
    val websiteUri: String = "",
    val careersUrl: String = "",
    val googleMapsUri: String = ""
)

data class PlaceResult(
    val placeId: String,
    val name: String,
    val category: String,
    val city: String,
    val formattedAddress: String,
    val distanceMeters: Int?,
    val contact: ContactInfo
)

data class LivePosting(
    val title: String,
    val employer: String,
    val source: String,
    val url: String,
    val postedAt: String,
    val snippet: String = ""
)

data class PortalLink(
    val source: String,
    val title: String,
    val url: String,
    val region: String
)

data class JobScanPayload(
    val livePostings: List<LivePosting>,
    val portalLinks: List<PortalLink>,
    val contact: ContactInfo,
    val scannedAt: String
)

data class LocationScanResponse(
    val places: List<PlaceResult>,
    val primaryPlace: PlaceResult?,
    val jobs: JobScanPayload?
)

data class SavedAlert(
    val id: String,
    val placeId: String,
    val placeName: String,
    val category: String,
    val city: String,
    val title: String,
    val source: String,
    val url: String,
    val matchType: String,
    val contactPhone: String,
    val contactEmail: String,
    val websiteUri: String,
    val status: String, // new | saved | applied | dismissed
    val createdAtMs: Long
)

data class UserSettings(
    val backendUrl: String,
    val categories: Set<String> = ALL_CATEGORIES.toSet(),
    val keywords: String = "",
    val regionMode: String = "both", // both | india | gulf
    val radiusMeters: Int = 250,
    val dwellMinutes: Int = 2,
    val cooldownDays: Int = 7,
    val dailyCap: Int = 6,
    val quietStartHour: Int = 22,
    val quietEndHour: Int = 7,
    val monitoringEnabled: Boolean = false
)
