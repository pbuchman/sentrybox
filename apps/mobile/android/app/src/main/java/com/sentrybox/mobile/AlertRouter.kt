package com.sentrybox.mobile

internal data class AlertBinding(val binding: String,val account: String,val expiresAt:Long)
internal data class PendingAlert(val id:String,val binding:String,val account:String)
internal data class AlertEnvelope(val id:String,val project:String,val environment:String,val cause:String,val binding:String)
internal val uuidPattern=Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",RegexOption.IGNORE_CASE)
internal object AlertRouter {
    private val fields=setOf("alertId","installationBinding","project","environment","cause")
    fun parse(data:Map<String,String>,active:AlertBinding?,now:Long):AlertEnvelope? {
        if(active==null || active.expiresAt<=now || data.keys!=fields)return null
        val id=data.getValue("alertId");val binding=data.getValue("installationBinding")
        val project=data.getValue("project");val environment=data.getValue("environment");val cause=data.getValue("cause")
        if(!uuidPattern.matches(id)||binding!=active.binding||!uuidPattern.matches(binding)||cause !in setOf("created","regressed"))return null
        if(!Regex("[a-zA-Z0-9._-]{1,128}").matches(project)||environment.isBlank()||environment.length>128||environment.any{Character.isISOControl(it)||Character.getType(it)==Character.FORMAT.toInt()})return null
        return AlertEnvelope(id,project,environment,cause,binding)
    }
    fun owned(pending:PendingAlert,account:String)=pending.account==account
}
