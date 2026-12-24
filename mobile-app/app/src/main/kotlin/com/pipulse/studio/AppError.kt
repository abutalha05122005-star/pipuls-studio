package com.pipulse.studio

/** A problem with a message that can be shown to the person as it is. */
open class AppError(message: String, cause: Throwable? = null) : Exception(message, cause)
