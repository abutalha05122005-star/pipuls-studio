package com.pipulse.studio

import com.pipulse.studio.ops.Pin
import com.pipulse.studio.ops.parseInterfaces
import com.pipulse.studio.ops.parsePing
import com.pipulse.studio.ops.parsePins
import com.pipulse.studio.ops.parseServices
import com.pipulse.studio.ops.parseTailscale
import com.pipulse.studio.ops.parseVitals
import com.pipulse.studio.vault.Device
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ParsersTest {
    @Test fun `reads the state of a Pi`() {
        val v = parseVitals(
            """
            stat1 cpu  100 0 100 800 0 0 0 0 0 0
            stat2 cpu  130 0 110 860 0 0 0 0 0 0
            host raspberrypi
            kernel 6.12.25+rpt-rpi-2712
            uptime 93784.12 300000.00
            temp 51400
            vcgencmd temp=52.1'C
            MemTotal:        8245000 kB
            MemAvailable:    6197000 kB
            disk /dev/mmcblk0p2 30000000 9000000 20000000 31% /
            tailscale 100.90.1.2
            """.trimIndent(),
        )
        assertEquals(40, v.cpuPercent)
        assertEquals(52.1, v.temperature!!, 0.01)
        assertEquals(2000, v.memoryUsedMb)
        assertEquals(31, v.diskPercent)
        assertEquals(93784L, v.uptimeSeconds)
        assertEquals("100.90.1.2", v.tailscaleAddress)
    }

    @Test fun `shows unknown values as unknown`() {
        val v = parseVitals("host box\nkernel 6.1")
        assertNull(v.cpuPercent)
        assertNull(v.temperature)
        assertNull(v.memoryTotalMb)
        assertNull(v.tailscaleAddress)
    }

    @Test fun `reads pins from both tools`() {
        val new = parsePins("pinctrl\n 2: a3    pu | hi // GPIO2 = SDA1\n17: op dh pd | hi // GPIO17 = output\n22: no    pd | -- // GPIO22 = none\n40: ip pd | lo // x = input")
        assertEquals(listOf(2, 17, 22), new.pins.map { it.number })
        assertEquals(Pin(2, "a3", true, "up", "SDA1"), new.pins[0])
        assertTrue(new.pins[1].isOutput)
        assertEquals(11, new.pins[1].header)
        assertNull(new.pins[2].isHigh)
        val old = parsePins("raspi-gpio\nGPIO 17: level=0 fsel=1 func=OUTPUT pull=DOWN\nGPIO 2: level=1 fsel=4 alt=0 func=SDA1 pull=UP\nGPIO 4: level=1 fsel=0 func=INPUT pull=UP")
        assertEquals(listOf("out", "a0", "in"), old.pins.map { it.mode })
        assertEquals(false, old.pins[0].isHigh)
    }

    @Test fun `lists services once, without templates and aliases`() {
        val list = parseServices(
            """
            ssh.service loaded active running OpenBSD Secure Shell server
            ghost.service not-found inactive dead ghost.service
            ● broken.service loaded failed failed A broken one
            getty@tty1.service loaded active running Getty on tty1
            @@files
            ssh.service enabled enabled
            sshd.service alias -
            getty@.service enabled enabled
            bluetooth.service disabled enabled
            dead.service masked enabled
            """.trimIndent(),
        )
        assertEquals(listOf("bluetooth", "broken", "dead", "getty@tty1", "ssh"), list.map { it.name })
        assertTrue(list.single { it.name == "ssh" }.isRunning)
        assertTrue(list.single { it.name == "dead" }.isMasked)
        assertEquals("OpenBSD Secure Shell server", list.last().description)
    }

    @Test fun `reads interfaces, Tailscale and ping`() {
        val i = parseInterfaces("lo UNKNOWN 127.0.0.1/8 ::1/128\neth0@if12 UP 192.168.1.20/24\nwlan0 DOWN\n")
        assertEquals(listOf("lo", "eth0", "wlan0"), i.map { it.name })
        assertEquals(listOf("192.168.1.20/24"), i[1].addresses)

        val t = parseTailscale("""{"BackendState":"Running","Self":{"HostName":"pi","TailscaleIPs":["100.1.1.1"],"OS":"linux","Online":true},"Peer":{"a":{"HostName":"zed","Online":false,"TailscaleIPs":null},"b":{"HostName":"","DNSName":"nas.tail1.ts.net.","Online":true,"TailscaleIPs":["100.1.1.3"]}},"New":1}""")
        assertEquals(listOf("nas", "zed"), t.peers.map { it.name })
        assertEquals("100.1.1.1", t.self?.address)
        assertNull(parseTailscale("""{"BackendState":"Stopped","Self":{"HostName":"pi"},"Peer":null}""").self)

        assertEquals("through a relay", parsePing("pong from nas (100.1.1.3) via DERP(sin) in 48ms").route)
        assertEquals("direct", parsePing("pong from nas (100.1.1.3) via 192.168.1.9:41641 in 3ms").route)
        assertEquals(0.4, parsePing("64 bytes from 1.1.1.1: icmp_seq=1 ttl=60 time=0.40 ms").milliseconds!!, 0.001)
        assertNull(parsePing("1 packets transmitted, 0 received").milliseconds)
    }

    @Test fun `knows Tailscale addresses`() {
        for (host in listOf("100.64.0.1", "100.127.9.9", "pi.tail1.ts.net", "PI.TAIL1.TS.NET.")) assertTrue(host, Device(host = host).isTailscale)
        for (host in listOf("100.63.0.1", "100.128.0.1", "192.168.1.2", "pi.local", "ts.net.example.com")) assertFalse(host, Device(host = host).isTailscale)
    }
}
