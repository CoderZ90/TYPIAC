use std::{io, net::Ipv4Addr};

#[derive(Clone)]
struct Candidate {
    ip: Ipv4Addr,
    wifi: bool,
    gateway: bool,
    metric: u32,
}

fn order(mut candidates: Vec<Candidate>) -> Vec<Ipv4Addr> {
    candidates.retain(|c| !c.ip.is_loopback() && !c.ip.is_unspecified() && !c.ip.is_link_local());
    candidates.sort_by_key(|c| (!c.wifi, !c.gateway, c.metric, c.ip));
    let mut result = Vec::new();
    for candidate in candidates {
        if !result.contains(&candidate.ip) {
            result.push(candidate.ip);
        }
    }
    result
}

/// Enumerate adapters locally; no DNS, internet connection, or routing probe.
/// Active Wi-Fi takes priority over Ethernet and VPN default routes.
#[cfg(windows)]
pub fn addresses() -> io::Result<Vec<Ipv4Addr>> {
    use windows_sys::Win32::{
        NetworkManagement::{IpHelper::*, Ndis::IfOperStatusUp},
        Networking::WinSock::{AF_INET, SOCKADDR_IN},
    };
    let mut bytes = 15_000_u32;
    for _ in 0..3 {
        // A typed allocation provides the alignment required by Windows.
        let count = (bytes as usize).div_ceil(std::mem::size_of::<IP_ADAPTER_ADDRESSES_LH>());
        let mut buffer = vec![IP_ADAPTER_ADDRESSES_LH::default(); count];
        let result = unsafe {
            GetAdaptersAddresses(
                AF_INET as u32,
                GAA_FLAG_SKIP_ANYCAST
                    | GAA_FLAG_SKIP_MULTICAST
                    | GAA_FLAG_SKIP_DNS_SERVER
                    | GAA_FLAG_INCLUDE_GATEWAYS,
                std::ptr::null(),
                buffer.as_mut_ptr(),
                &mut bytes,
            )
        };
        if result == 111 {
            continue;
        } // ERROR_BUFFER_OVERFLOW: adapter list changed.
        if result == 232 {
            return Ok(Vec::new());
        } // ERROR_NO_DATA.
        if result != 0 {
            return Err(io::Error::from_raw_os_error(result as i32));
        }
        let mut candidates = Vec::new();
        let mut next = buffer.as_mut_ptr();
        // Windows returns a linked list whose nodes and address buffers remain
        // valid until this backing allocation is dropped. Do not resize it here.
        unsafe {
            while let Some(adapter) = next.as_ref() {
                if adapter.OperStatus == IfOperStatusUp
                    && matches!(adapter.IfType, IF_TYPE_IEEE80211 | IF_TYPE_ETHERNET_CSMACD)
                {
                    let mut unicast = adapter.FirstUnicastAddress;
                    while let Some(address) = unicast.as_ref() {
                        let socket = address.Address.lpSockaddr;
                        if !socket.is_null()
                            && address.Address.iSockaddrLength as usize
                                >= std::mem::size_of::<SOCKADDR_IN>()
                            && (*socket).sa_family == AF_INET
                        {
                            let socket = &*socket.cast::<SOCKADDR_IN>();
                            candidates.push(Candidate {
                                ip: Ipv4Addr::from(socket.sin_addr.S_un.S_addr.to_ne_bytes()),
                                wifi: adapter.IfType == IF_TYPE_IEEE80211,
                                gateway: !adapter.FirstGatewayAddress.is_null(),
                                metric: adapter.Ipv4Metric,
                            });
                        }
                        unicast = address.Next;
                    }
                }
                next = adapter.Next;
            }
        }
        return Ok(order(candidates));
    }
    Err(io::Error::other(
        "Network adapters kept changing; try again shortly.",
    ))
}

#[cfg(not(windows))]
pub fn addresses() -> io::Result<Vec<Ipv4Addr>> {
    Ok(Vec::new())
}

pub fn connection_text(addresses: &[Ipv4Addr], code: &str) -> String {
    let mut text = String::from("PHONE WHEEL - CURRENT CONNECTION\n\n");
    if addresses.is_empty() {
        text.push_str("No active Wi-Fi/Ethernet IPv4 address. Connect the PC to Wi-Fi or your phone hotspot.\n");
    } else {
        text.push_str("On your phone, open (Wi-Fi address first):\n");
        for ip in addresses {
            text.push_str(&format!("https://{ip}:8443/\n"));
        }
    }
    text.push_str(&format!("\nPairing code: {code}\n\nThe receiver must be running. It watches for network changes every 3 seconds.\nAfter switching networks, use the current link and calibrate again.\nYour pairing code stays the same; a new address may ask you to enter it again.\n"));
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    fn candidate(ip: [u8; 4], wifi: bool, metric: u32) -> Candidate {
        Candidate {
            ip: ip.into(),
            wifi,
            gateway: true,
            metric,
        }
    }
    #[test]
    fn wifi_beats_vpn_metric_and_invalid_addresses_are_removed() {
        let result = order(vec![
            candidate([172, 19, 0, 1], false, 1),
            candidate([10, 43, 240, 27], true, 50),
            candidate([127, 0, 0, 1], true, 0),
            candidate([169, 254, 1, 1], true, 0),
            candidate([10, 43, 240, 27], true, 50),
        ]);
        assert_eq!(
            result,
            vec![Ipv4Addr::new(10, 43, 240, 27), Ipv4Addr::new(172, 19, 0, 1)]
        );
    }
    #[test]
    fn changed_network_produces_current_link_with_same_code() {
        let old = connection_text(&[Ipv4Addr::new(10, 21, 109, 229)], "12345678");
        let new = connection_text(&[Ipv4Addr::new(10, 43, 240, 27)], "12345678");
        assert!(old.contains("https://10.21.109.229:8443/"));
        assert!(!new.contains("10.21.109.229"));
        assert!(new.contains("https://10.43.240.27:8443/"));
        assert!(new.contains("12345678"));
        assert!(connection_text(&[], "12345678").contains("No active"));
    }
}
