package com.sentrybox.mobile

import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

// Only fixed categories cross the bridge. Exception text may include endpoint
// details and request parameters.
internal fun transportFailure(error: Exception): String = when (error) {
    is UnknownHostException -> "DNS_ERROR"
    is SocketTimeoutException -> "TIMEOUT"
    is SSLException -> "TLS_ERROR"
    else -> "UNREACHABLE"
}

internal fun isAnonymousSessionReply(status: Int, code: String?): Boolean =
    status == 401 && code == "unauthorized"

internal fun serviceFailure(status: Int): String = when (status) {
    403 -> "SERVER_ERROR"
    in 500..599 -> "SERVER_ERROR"
    else -> "UNREACHABLE"
}
