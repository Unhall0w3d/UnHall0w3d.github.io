---
title: "Webex Calling SGW: GoDaddy R1v1 Renewal and Connector Recovery"
description: "Renew a GoDaddy R1v1 certificate on an IOS XE Webex Calling Survivability Gateway using a G2 cross-signed parallel trustpoint, then diagnose and recover a stalled NETCONF connector."
pubDate: 2026-12-01T15:00:00-05:00
pillar: "unified-communications"
tags: ["ios-xe", "security", "health-checks"]
validation:
  posture: "reference"
  testedOn: "Cisco Catalyst C8200L running IOS XE 17.12.05a (Webex Calling Survivability Gateway)"
  limits: "Validated for SIP TLS certificate presentation using a serverAuth-only GoDaddy R1v1 DV leaf and Control Hub sync recovery; end-to-end survivability failover calling and outbound LGW mTLS clientAuth EKU compatibility are separate checks."
---

## A Routine Certificate Renewal—Until It Wasn't

Certificate renewals on Cisco voice gateways are supposed to be boring. Pull your pre-change inventory, stage the new chain, cut over the trustpoint, verify the handshake, save the config, and move on with your day.

This one started out looking exactly like that: a soon-to-expire GoDaddy G2-backed identity certificate on a Cisco Catalyst C8200L running IOS XE `17.12.05a`, acting as a Webex Calling Survivability Gateway (SGW).

Then two problems showed up at the same time.

First, GoDaddy no longer issues Domain Validated (DV) certificates off its legacy **G2** root hierarchy. The replacement leaf returned by the client was signed by **`GoDaddy TLS Intermediate CA DV - R1v1`**, which chains up to GoDaddy's newer **R1** root—and Cisco's published Webex Calling trust group expects the legacy **G2** anchor. On top of that, the replacement leaf had been signed against the router's existing **non-exportable** RSA key, which meant we wanted a parallel cutover that kept the original trustpoint intact for rollback without forcing a key regeneration or a repurchased certificate.

Second—and much more dangerous if you only look at the ticket in front of you—Control Hub showed the gateway's Managed Gateway Connector had already been **red and unavailable for days**, while the old G2 certificate was still valid.

Fixing the certificate alone would have left survivability sync quietly broken. Here is how both halves came apart, what actually brought the gateway back to green, and where the real boundaries are.<!--more-->

## What Changed With GoDaddy R1v1 (And One EKU Catch)

Starting in mid-2026, GoDaddy transitioned DV TLS issuance from its legacy `G2` hierarchy to its `R1` root hierarchy (`GoDaddy TLS Intermediate CA DV - R1v1` → `GoDaddy TLS Root CA - R1`) and dropped the `clientAuth` Extended Key Usage (EKU) from DV certificates to align with browser root-program rules.

That creates two separate things to verify before touching IOS XE:

1. **Trust-chain anchor:** Webex Calling Survivability Gateways validate against the trusted **G2** root (`Go Daddy Root Certificate Authority - G2`). If you install only the R1v1 intermediate and native self-signed R1 root, you end up with an untrusted chain (often surfacing in Control Hub / gateway logs as error `31117`). The supported workaround is GoDaddy's **R1 cross-signed by G2** bridge certificate (`gd_tls_root-r1-cross-g2.crt.pem`), giving IOS XE a clean path:

   `Leaf → R1v1 Intermediate → R1 Cross-Signed by G2 → G2 Root`

2. **Extended Key Usage (`serverAuth` only):** On the renewed GoDaddy R1v1 DV leaf we validated offline, `X509v3 Basic Constraints` was `CA:FALSE` and `X509v3 Extended Key Usage` contained **`TLS Web Server Authentication` only**—no `TLS Web Client Authentication`.
   - For a **Survivability Gateway** acting as the TLS server on port `5061`, `serverAuth` plus the G2-anchored cross-signed chain satisfied SIP TLS certificate verification and Control Hub sync.
   - **Boundary warning:** If your router shares this same trustpoint with an outbound Webex **Local Gateway (LGW)** mTLS trunk where the remote peer enforces `clientAuth` EKU on client certificates, do not assume a `serverAuth`-only DV R1v1 leaf is a drop-in replacement. Verify your EKU and trunk requirements before cutting over.

## Part 1 — Staged Certificate Renewal Without Losing Rollback

### Step 1: Pre-Change Inventory and CYA

Before adding a single trustpoint, capture the existing PKI state, RSA key labels, active trustpoint references, and running/startup chains. The examples below use `webex-sgw` (original identity), `webex-sgw-r1` (replacement identity), and `GoDaddyCross` (the R1-cross-G2 bridge). Substitute your own deployment names.

```text
show version
show clock detail
show crypto pki certificates
show crypto pki trustpoints
show crypto pki trustpool
show crypto key mypubkey rsa
show running-config | section ^crypto pki trustpoint
show running-config | include trustpoint
show running-config | section ^sip-ua
show running-config | section ^voice register global
show running-config | section ^voice class tls-profile
```

Grab the certificate chains from both running and startup configs and inspect `nvram:` as well:

```text
show running-config | section ^crypto pki certificate chain webex-sgw
show startup-config | section ^crypto pki certificate chain webex-sgw
dir nvram:
```

Two operational habits matter here:

- **Do not rely on "reload without saving" as your PKI rollback.** Startup configs can reference separate certificate files stored in NVRAM. Keep external copies of the original leaf, issuing intermediate, and config inventory before starting.
- **Do not zeroize or regenerate the shared RSA key.** Because the replacement leaf was issued against the existing non-exportable key, keeping that key untouched lets both the old and new identity trustpoints coexist safely on IOS XE `17.12.05a`.

### Step 2: Validate the Modulus, EKU, and G2 Chain Offline

Do this on a workstation before your maintenance window. Grab the renewed leaf along with GoDaddy's official CA files from the [GoDaddy certificate repository](https://certs.godaddy.com/repository/).

| File | Role in the chain |
| --- | --- |
| `gdroot-g2.crt.pem` | Legacy G2 trust anchor (already present in this gateway's trustpool) |
| `gd_tls_root-r1-cross-g2.crt.pem` | R1 root **cross-signed by G2** (do not use the native self-signed R1 root) |
| `gd_tls_issuing_dv-r1v1.crt.pem` | `GoDaddy TLS Intermediate CA DV - R1v1` issuing intermediate |
| `gd_bundle_dv-r1-g2.crt.pem` | Cross-signed bundle used for offline chain verification |
| `<LEAF_CERT.pem>` | Renewed gateway identity certificate |

Inspect the leaf's subject, SANs, EKU, and full RSA modulus:

```bash
LEAF='<LEAF_CERT.pem>'
FQDN='<GATEWAY_FQDN>'
GW='<GATEWAY_IP>'

openssl x509 -in "$LEAF" -noout -subject -issuer -dates -serial \
  -ext basicConstraints,subjectAltName,extendedKeyUsage
openssl x509 -in "$LEAF" -noout -modulus
```

Compare the **entire** modulus hex string against `show crypto key mypubkey rsa` on the router—matching key size or just the first few bytes is not enough. If the modulus does not match `<EXISTING_RSA_KEY>`, stop here; IOS XE will reject the import.

Next, verify that the leaf chains cleanly back to the explicit G2 root and inspect the individual CA fingerprints against GoDaddy's published repository:

```bash
openssl verify -show_chain -purpose sslserver \
  -trusted gdroot-g2.crt.pem \
  -untrusted gd_bundle_dv-r1-g2.crt.pem "$LEAF"

openssl x509 -in gd_tls_root-r1-cross-g2.crt.pem \
  -noout -subject -issuer -fingerprint -sha256
openssl x509 -in gd_tls_issuing_dv-r1v1.crt.pem \
  -noout -subject -issuer -fingerprint -sha256
```

You want `OK` anchored explicitly at `Go Daddy Root Certificate Authority - G2`:

```text
<LEAF_CERT.pem>: OK
Chain:
depth=0: CN=<GATEWAY_FQDN>
depth=1: C=US, O=GoDaddy.com, Inc., OU=http://certs.godaddy.com/repository/, CN=GoDaddy TLS Intermediate CA DV - R1v1
depth=2: C=US, O=GoDaddy.com, Inc., CN=GoDaddy TLS Root CA - R1
depth=3: C=US, ST=Arizona, L=Scottsdale, O=GoDaddy.com, Inc., CN=Go Daddy Root Certificate Authority - G2
```

Offline verification proves the math and chain structure. It does not prove Webex accepts the gateway yet—that comes after cutover.

### Step 3: Install the G2-Cross-Signed R1 Trustpoint

On our C8200L, the G2 root was already present in the trustpool, so no separate G2 root trustpoint or trustpool refresh was required. (Check `show crypto pki trustpool` from Step 1; if G2 is absent on your box, resolve that prerequisite first.)

Create a dedicated trustpoint for the cross-signed R1 certificate and authenticate it:

```text
configure terminal
crypto pki trustpoint GoDaddyCross
 enrollment terminal
 revocation-check none
 hash sha512
 exit
crypto pki authenticate GoDaddyCross
```

Paste only the PEM block from `gd_tls_root-r1-cross-g2.crt.pem`. Before typing `yes`, confirm the prompt shows **Subject** `GoDaddy TLS Root CA - R1` and **Issuer** `Go Daddy Root Certificate Authority - G2`.

```text
end
show crypto pki certificates GoDaddyCross
show crypto pki certificates webex-sgw
```

### Step 4: Create a Parallel Identity Trustpoint Bound to the Existing Key

If you try to re-authenticate the existing `webex-sgw` trustpoint in place, IOS XE refuses with:

> `Please delete your existing CA certificate first.`

Do not delete it. Deleting the original CA tears down your clean rollback path before the new chain is proven. Instead, create a parallel trustpoint (`webex-sgw-r1`) pointing at the exact same RSA keypair (`<EXISTING_RSA_KEY>`).

Mirror your existing trustpoint's naming and enrollment attributes—in our validated config, the legacy `webex-sgw` trustpoint carried `revocation-check crl`, while `webex-sgw-r1` and `GoDaddyCross` were intentionally configured with `revocation-check none` and `hash sha512`. (Note: `hash sha512` is already the strongest SHA-2 option IOS XE supports in trustpoint configuration, though the CA ultimately selects the signature hash on the issued leaf. Do not copy `revocation-check crl` onto a replacement trustpoint unless you have confirmed your gateway can reliably reach the CA's CRL distribution points.)

```text
configure terminal
crypto pki trustpoint webex-sgw-r1
 enrollment terminal
 fqdn <GATEWAY_FQDN>
 subject-name cn=<GATEWAY_FQDN>
 subject-alt-name <GATEWAY_FQDN>
 revocation-check none
 rsakeypair <EXISTING_RSA_KEY>
 hash sha512
 exit
end
show running-config | section ^crypto pki trustpoint webex-sgw-r1
show crypto pki certificates webex-sgw
```

### Step 5: Authenticate the R1v1 Intermediate and Import the Leaf

Authenticate `webex-sgw-r1` with `gd_tls_issuing_dv-r1v1.crt.pem`:

```text
configure terminal
crypto pki authenticate webex-sgw-r1
```

Confirm Subject `GoDaddy TLS Intermediate CA DV - R1v1` and Issuer `GoDaddy TLS Root CA - R1`. Because `GoDaddyCross` is already authenticated, IOS XE should report:

> `Certificate validated - Signed by existing trustpoint CA certificate.`

Now import the renewed identity certificate:

```text
crypto pki import webex-sgw-r1 certificate
```

Paste only the complete leaf PEM from `<LEAF_CERT.pem>`. Expect `% Router Certificate successfully imported.` Stop immediately if IOS prompts to delete a trustpoint or replace the shared key.

Verify that all three trustpoints coexist cleanly before changing SIP TLS:

```text
end
show crypto pki certificates webex-sgw-r1
show crypto pki certificates webex-sgw
show crypto pki certificates GoDaddyCross
```

### Step 6: Cut Over `sip-ua` and Validate Live SIP TLS

In this deployment, `sip-ua` was the sole active reference to the gateway trustpoint—there were no `voice class tls-profile` or `dial-peer` trustpoint overrides to chase down. (Always check your Step 1 `show running-config | include trustpoint` output first.)

Switch SIP signaling to `webex-sgw-r1`:

```text
configure terminal
sip-ua
 crypto signaling default trustpoint webex-sgw-r1
end
show running-config | section ^sip-ua
show running-config | include trustpoint
show sip-ua connections tcp tls detail
```

Your resulting `sip-ua` block should look like:

```text
sip-ua
 no remote-party-id
 transport tcp tls v1.2
  crypto signaling default trustpoint webex-sgw-r1
```

One small naming trap to ignore: under `voice register global`, the survivability operating mode is also named `webex-sgw`. That is a mode keyword, not a trustpoint reference—leave it alone.

If you are inside an approved maintenance window with zero active calls and need to force SIP services to bounce cleanly, verify `show call active voice brief` is empty before cycling:

```text
show call active voice brief
configure terminal
voice service voip
 sip
  call service stop
  do show call active voice brief
  no call service stop
end
```

That step is service-affecting and still does not guarantee every long-lived TLS session renegotiates immediately, so treat it as maintenance-window-only. If anything goes sideways, rollback is one line as long as `webex-sgw` is still valid:

```text
configure terminal
sip-ua
 crypto signaling default trustpoint webex-sgw
end
```

Now validate what the router actually presents on TCP port `5061` from your workstation:

```bash
openssl s_client -connect "${GW}:5061" -servername "$FQDN" \
  -tls1_2 -showcerts -CAfile gdroot-g2.crt.pem \
  -verify_hostname "$FQDN" -verify_return_error </dev/null
```

Check the output for three things:

1. The new leaf serial number, followed by `GoDaddy TLS Intermediate CA DV - R1v1` and the G2-cross-signed `GoDaddy TLS Root CA - R1` (the G2 root itself does not need to be sent over the wire).
2. `Verification: OK` and `Verify return code: 0 (ok)`.
3. **Do not panic over a trailing TLS alert 40 (`handshake failure`).** In our live check, `openssl s_client` verified the server certificate chain and hostname cleanly (`Verify return code: 0 (ok)`), and *then* received TLS alert 40 because CUBE requested a client certificate for mTLS and our diagnostic client did not send one. That proves the router is serving the right chain; it is not a full mTLS call test.

---

## Part 2 — The Quiet Failure Nobody Noticed: Connector Offline

With SIP TLS presenting the new G2-cross-signed chain cleanly, we checked Webex Control Hub—and ran straight into the second problem.

The gateway's Managed Gateway Connector wasn't just unhappy after the renewal. Looking at the timestamps and logs, it had been **red / unavailable for days beforehand**, while the legacy G2 certificate was still valid. A previous gateway reload had brought the connector up temporarily, only for it to drop offline again.

### Step 7: Check Connector Status and Pull Logs Before Restarting Anything

Launch the Webex connector onboarding script from IOS XE:

```text
tclsh bootflash:/gateway_connector/gateway_onboarding.tcl
```

Choose **`s` (Display Status Page)** first (if the script self-updates, relaunch it as prompted). Here is the trap: the status page can report `GuestShell RUNNING` and `Management Connector RUNNING` with all interfaces up, while cloud telemetry and sync are completely dead. Local `RUNNING` status does not equal healthy cloud sync.

Before kicking any service, choose **`l` (Collect Logs)** from the same menu and export the archive off `bootflash:/guest-share/` so you have a chronological record:

```text
dir bootflash:/guest-share/
copy bootflash:/guest-share/<LOG_BUNDLE.tar.gz> scp:
```

In our log review, these signatures helped separate symptoms from causes:

| Log / alarm signature | What it actually tells you |
| --- | --- |
| `31200` | Generic internal server error during sync; symptom, not root cause |
| `31117` | Failed to fetch SIP authentication info; classic certificate-chain compatibility context |
| `61005` | Local NETCONF connection failure between GuestShell and IOS XE |
| `401 Unauthorized` | Cloud endpoint authorization failure |
| `Ping failed` / `EOF` | Possible outbound WebSocket instability |
| `Start request repeated too quickly` | `systemd` exhausted the restart limit on `gateway_telemetry` |

In our incident, the timestamps made the timeline clear: `61005` NETCONF failures and `gateway_telemetry` restart exhaustion had already started *before* the certificate renewal.

### Step 8: Check NETCONF-YANG, NTP, and Local Port 830 From Inside GuestShell

First check IOS XE's NETCONF-YANG state, management processes, and clock:

```text
show running-config | include ^netconf
show netconf-yang status
show netconf-yang sessions
show netconf-yang statistics
show platform software yang-management process
show clock detail
show ntp status
show ntp associations
```

You want `netconf-yang` enabled on SSH port `830`, healthy NTP sync, and the core YANG processes (`confd`, `nesd`, `syncfd`, `ncsshd`, `dmiauthd`, `nginx`, `ndbmand`, `pubd`) running (`gnmib` is not required for NETCONF). In our broken state, NTP and the processes were fine, **but `show netconf-yang sessions` and `show netconf-yang statistics` sat flat at zero sessions and zero RPCs.**

One CLI quirk worth noting: empty output from `show tcp brief all | include 830` does not prove port `830` is down. Test directly from inside `guestshell` instead:

```bash
guestshell
```

Once inside GuestShell, confirm routing and probe TCP `22` and `830` straight to the gateway address:

```bash
GW='<GATEWAY_IP>'
ping -c 3 -W 2 "$GW"

python3 - "$GW" <<'PY'
import socket, sys
host = sys.argv[1]
for port in (22, 830):
    try:
        with socket.create_connection((host, port), timeout=5) as s:
            print(f"TCP/{port}: CONNECTED")
            print("  Banner:", s.recv(1024).decode(errors="replace").strip())
    except Exception as e:
        print(f"TCP/{port}: {type(e).__name__} - {e}")
PY
```

Our probe came back clean on both ports (`TCP/22 CONNECTED` with the Cisco SSH banner, and `TCP/830 CONNECTED` with the OpenSSH NETCONF banner). That ruled out VirtualPortGroup routing, ACLs, and dead listeners in ten seconds.

*(Optional isolation step: if you want to prove whether the existing credential itself is rejected before rotating it, you can run `ssh -vvv -o ConnectTimeout=5 -o PreferredAuthentications=password,keyboard-interactive -o PubkeyAuthentication=no -p 830 -s "<EXISTING_USER>@${GW}" netconf` from GuestShell. A valid login returns an XML `<hello>` capability block; `Permission denied` points straight at credentials or AAA. We skipped directly to credential replacement in our maintenance window, which is worth noting honestly below.)*

### Step 9: Create a Fresh IOS Account and Re-Bind It Through the Onboarding Script

Rather than hand-editing files inside GuestShell, create a dedicated privilege-15 local account on IOS XE and feed it through Cisco's supported menu:

```text
configure terminal
username <CONNECTOR_USER> privilege 15 secret <STRONG_PASSWORD>
end
```

*(Enter the password interactively and mind your terminal scrollback/session logs. Keep the prior connector account intact until the new one is proven—then come back and remove the old account during closeout so you aren't leaving stale privilege-15 credentials sitting in the config.)*

Next, update the connector's stored gateway credentials using the interactive Tcl menu:

```text
tclsh bootflash:/gateway_connector/gateway_onboarding.tcl
```

From the menu, choose:

1. **`v`** — *View and Modify Cloud Connector Settings*
2. **`c`** — *Update Gateway Credentials*

Enter `<CONNECTOR_USER>` and `<STRONG_PASSWORD>` when prompted. Local NETCONF credentials are separate from Webex cloud enrollment, so updating them does **not** require re-enrolling the gateway in Control Hub.

### Step 10: Verify Telemetry, NETCONF RPCs, and Control Hub Sync

Drop back into `guestshell` and check `gateway_telemetry`, then verify IOS XE NETCONF counters:

```bash
guestshell
systemctl is-active gateway_telemetry
systemctl status gateway_telemetry --no-pager
systemctl is-failed gateway_telemetry
journalctl -u gateway_telemetry -n 100 --no-pager
exit
```

```text
show netconf-yang sessions
show netconf-yang statistics
show logging | include WEBEXSGW
show voice register webex-sgw users brief
```

This time everything lit up immediately:

- `gateway_telemetry` stayed `active` with no restart-limit loops.
- `show netconf-yang sessions` jumped from **`0` to `1`** over `netconf-ssh` using the new username from the GuestShell address.
- `show netconf-yang statistics` moved from **`0` to `44` incoming RPCs** and **`0` to `9` notifications**, with **zero errors and zero drops**.
- Control Hub flipped from **red (Unavailable)** to **green (Available)**, and a manual Sync logged:

```text
%WEBEXSGW-5-SYNC: sync start
%WEBEXSGW-5-SYNC: sync successful
```

In Control Hub, verify both **Last Data Sync** and **Last Successful Data Sync** advance (**Last Survivability Event** only updates when an actual survivability failover occurs).

One honest caveat on root cause: because we rotated straight to a fresh account without running the interactive `ssh -p 830 ... -s netconf` check against the old one first, this recovery proves that updating the gateway credentials through `gateway_onboarding.tcl` durably restored authenticated NETCONF and telemetry—it does **not** prove whether the original password was wrong versus corrupted/stalled connector state that the update sequence cleared. Either way, unlike the earlier reboot, the fix held.

## Closeout and Post-Change Checks

Once Control Hub stays green and sync succeeds cleanly, save the running configuration and verify both the active `sip-ua` binding and the persisted certificate chains in `startup-config`:

```text
copy running-config startup-config

show crypto pki certificates webex-sgw-r1
show crypto pki certificates GoDaddyCross
show crypto pki certificates webex-sgw
show running-config | section ^sip-ua
show startup-config | section ^sip-ua
show startup-config | section ^crypto pki certificate chain webex-sgw-r1
show startup-config | section ^crypto pki certificate chain GoDaddyCross
show netconf-yang sessions
show netconf-yang statistics
```

Once you have confirmed sustained stability over monitoring, retire the superseded local connector account if it is no longer needed, and keep `webex-sgw` untouched until its natural expiration (or until you are well past any rollback window). A router reload is not required for either the certificate cutover or the connector recovery.

End-to-end survivability failover testing—dropping cloud reachability and verifying local phone registration and PSTN calling—remains a separate maintenance-window validation from certificate presentation and Control Hub sync.

## Reference Documentation

- [Cisco TAC 226565 — Webex Calling Survivability Gateway Certificate Chain Compatibility Issue](https://www.cisco.com/c/en/us/support/docs/unified-communications/webex-calling/226565-webex-calling-survivability-gateway.html)
- [Cisco TAC 226646 — Resolve Webex Calling Survivability Gateway Sync Failure Due to Unsupported GoDaddy R1 Certificate Chain](https://www.cisco.com/c/en/us/support/docs/unified-communications/webex-calling/226646-resolve-webex-calling-survivability.html)
- [Webex Help — Enroll Cisco IOS Managed Gateways to Webex Cloud (`xftgfc`)](https://help.webex.com/en-us/article/xftgfc/Enroll-Cisco-IOS-managed-gateways-to-Webex-Cloud)
- [Cisco TAC 220422 — Configure CA Signed Certificates with IOS XE PKI](https://www.cisco.com/c/en/us/support/docs/security-vpn/public-key-infrastructure-pki/220422-configure-ca-signed-certificates-with-io.html)
- [GoDaddy Certificate Repository](https://certs.godaddy.com/repository/)
- [GoDaddy Help 42783 — Removing ClientAuth EKU and Transitioning to the R1 Root Hierarchy](https://www.godaddy.com/help/why-is-godaddy-removing-clientauth-eku-and-transitioning-to-the-r1-root-hierarchy-for-dv-tls-issuance-42783)
