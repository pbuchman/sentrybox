package com.sentrybox.mobile

import android.content.SharedPreferences
import java.io.File
import java.lang.reflect.Proxy
import java.util.Properties
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class AlertStoreTest {
    @get:Rule val folder=TemporaryFolder()
    private val binding="22222222-2222-4222-8222-222222222222"
    private val day=86_400_000L
    private fun alert(index:Int)=AlertEnvelope("11111111-1111-4111-8111-"+index.toString(16).padStart(12,'0'),"A","prod","created",binding)

    @Test fun duplicate_and_switched_owner_use_persisted_alert_store() {
        val file=folder.newFile()
        val message=alert(1)
        var displayed=0
        AlertStore(reopen(file)).displayOnce(message,"owner-a",day){displayed++}
        val restarted=AlertStore(reopen(file))
        restarted.displayOnce(message,"owner-a",day+1){displayed++}
        assertEquals(1,displayed)
        restarted.acceptTap(message.id,binding)
        assertEquals(message.id,AlertStore(reopen(file)).pending("owner-a")?.id)
        assertNull(AlertStore(reopen(file)).pending("owner-b"))
        assertNull(AlertStore(reopen(file)).pending("owner-a"))
    }

    @Test fun current_delivery_is_not_dropped_after_4096_distinct_alerts() {
        val file=folder.newFile()
        val persisted=reopen(file)
        val seed=persisted.edit()
        for(i in 0 until 4096)seed.putString("seen.${alert(i).id}","$day|$binding|owner-a")
        seed.apply()
        var displayed=0
        val message=alert(4097)
        AlertStore(reopen(file)).displayOnce(message,"owner-a",day+1){displayed++}
        assertEquals(1,displayed)
        val restarted=AlertStore(reopen(file))
        restarted.displayOnce(message,"owner-a",day+2){displayed++}
        restarted.displayOnce(alert(1),"owner-a",day+2){displayed++}
        assertEquals(1,displayed)
        restarted.acceptTap(message.id,binding)
        assertEquals(message.id,AlertStore(reopen(file)).pending("owner-a")?.id)
    }

    @Test fun a_delayed_binding_read_does_not_assign_the_previous_installation_to_another_owner() {
        val file=folder.newFile()
        val previous=alert(0).binding
        val replacement="33333333-3333-4333-8333-333333333333"
        AlertStore(reopen(file)).bind(previous,"owner-a")
        val ownerB=NativeSession("synthetic-session",day,"owner-b")
        val interleaved=reopen(file){key,state->
            if(key=="binding") {
                state["binding"]=replacement
                state["owner"]="owner-b"
                file.outputStream().use{output->operand(state).store(output,null)}
            }
        }
        assertNotEquals(previous,AlertStore(interleaved).binding(ownerB)?.binding)
        val changed=AlertStore(reopen(file))
        changed.bind(replacement,"owner-b")
        assertEquals(replacement,AlertStore(reopen(file)).binding(ownerB)?.binding)
    }

    @Test fun expired_delivery_proofs_are_removed_and_display_failure_can_retry() {
        val file=folder.newFile()
        val first=alert(1)
        val next=alert(2)
        AlertStore(reopen(file)).displayOnce(first,"owner-a",day){}
        var displayed=0
        val interrupted=runCatching {
            AlertStore(reopen(file)).displayOnce(next,"owner-a",2*day){throw IllegalStateException("synthetic")}
        }
        assertTrue(interrupted.isFailure)
        val restarted=AlertStore(reopen(file))
        restarted.displayOnce(next,"owner-a",2*day){displayed++}
        assertEquals(1,displayed)
        val prefs=reopen(file)
        assertNull(prefs.getString("seen.${first.id}",null))
        assertNotNull(prefs.getString("seen.${next.id}",null))
    }

    // SharedPreferences API with a real backing file. Every open loads from disk;
    // the tested routing, deduplication and pending-owner code is production AlertStore.
    private fun reopen(file:File,afterRead:(String,MutableMap<String,String>)->Unit={_,_->}):SharedPreferences {
        val properties=Properties().apply{file.inputStream().use(::load)}
        val values=properties.stringPropertyNames().associateWith(properties::getProperty).toMutableMap()
        val api=SharedPreferences::class.java
        return api.cast(Proxy.newProxyInstance(api.classLoader,arrayOf(api)){_,method,args->
            when(method.name) {
                "getString" -> {
                    val key=args!![0] as String
                    val value=values[key] ?: args[1]
                    afterRead(key,values)
                    value
                }
                "getAll" -> values.toMap()
                "edit" -> {
                    val changes=mutableMapOf<String,String?>()
                    val editor=SharedPreferences.Editor::class.java
                    Proxy.newProxyInstance(editor.classLoader,arrayOf(editor)){self,op,params->
                        when(op.name) {
                            "putString" -> {changes[params!![0] as String]=params[1] as String?;self}
                            "remove" -> {changes[params!![0] as String]=null;self}
                            "apply","commit" -> {
                                for((key,value) in changes)if(value==null)values.remove(key)else values[key]=value
                                file.outputStream().use{output->operand(values).store(output,null)}
                                if(op.name=="commit")true else null
                            }
                            else -> error("Unsupported test editor operation: ${op.name}")
                        }
                    }
                }
                else -> error("Unsupported test preference operation: ${method.name}")
            }
        })!!
    }

    private fun operand(values:Map<String,String>)=Properties().apply{putAll(values)}
}
