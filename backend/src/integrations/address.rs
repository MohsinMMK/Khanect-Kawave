//! Where a webhook may be sent. An owner types the address, so it must never
//! reach this server, its database or the network it stands in. The name is
//! looked up here at every connection and the checked address is the one
//! dialled, so a name that changes in between gains nothing.
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::Arc;

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use url::{Host, Url};

use crate::error::AppError;

const LONGEST: usize = 2000;

const fn v4_block(a: u8, b: u8, c: u8, d: u8, bits: u32) -> (u32, u32) {
    (u32::from_be_bytes([a, b, c, d]), u32::MAX << (32 - bits))
}

/// IPv4 ranges that are not the public internet (IANA special-purpose list).
const CLOSED_V4: [(u32, u32); 15] = [
    v4_block(0, 0, 0, 0, 8),
    v4_block(10, 0, 0, 0, 8),
    v4_block(100, 64, 0, 0, 10),
    v4_block(127, 0, 0, 0, 8),
    v4_block(169, 254, 0, 0, 16),
    v4_block(172, 16, 0, 0, 12),
    v4_block(192, 0, 0, 0, 24),
    v4_block(192, 0, 2, 0, 24),
    v4_block(192, 88, 99, 0, 24),
    v4_block(192, 168, 0, 0, 16),
    v4_block(198, 18, 0, 0, 15),
    v4_block(198, 51, 100, 0, 24),
    v4_block(203, 0, 113, 0, 24),
    v4_block(224, 0, 0, 0, 4),
    v4_block(240, 0, 0, 0, 4),
];

fn public_v4(ip: Ipv4Addr) -> bool {
    let bits = u32::from(ip);
    CLOSED_V4.iter().all(|(net, mask)| bits & mask != *net)
}

/// Only the ranges given out to the public internet (`2000::/3`), without
/// those inside it that carry an IPv4 address or are kept for other uses.
fn public_v6(ip: Ipv6Addr) -> bool {
    let part = ip.segments();
    let kept_apart = (part[0] == 0x2001 && part[1] < 0x0200)
        || (part[0] == 0x2001 && part[1] == 0x0db8)
        || part[0] == 0x2002
        || (part[0] == 0x3fff && part[1] < 0x1000);
    part[0] & 0xe000 == 0x2000 && !kept_apart
}

pub(crate) fn is_public(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(ip) => public_v4(ip),
        IpAddr::V6(ip) => public_v6(ip),
    }
}

fn host_ip(url: &Url) -> Option<IpAddr> {
    match url.host()? {
        Host::Ipv4(ip) => Some(ip.into()),
        Host::Ipv6(ip) => Some(ip.into()),
        Host::Domain(_) => None,
    }
}

/// The one receiver on this computer a test may use, by exact scheme, IP
/// address and port. Anything but a loopback address is refused, so a wrong
/// setting opens nothing else.
pub(crate) fn test_receiver(raw: &str) -> Option<String> {
    let url = Url::parse(raw.trim()).ok()?;
    host_ip(&url)
        .is_some_and(|ip| ip.is_loopback())
        .then(|| url.origin().ascii_serialization())
}

/// Where webhooks may go on this Kawave.
#[derive(Debug, Clone, Default)]
pub(crate) struct Reach {
    /// Kawave's own host name, which is never a receiver.
    pub(crate) own_host: Option<String>,
    pub(crate) test_receiver: Option<String>,
}

impl Reach {
    /// The address as it will be used, or why it cannot be. Read again
    /// before every try: the rules may be newer than the address.
    pub(crate) fn checked(&self, raw: &str) -> Result<Url, AppError> {
        let raw = raw.trim();
        let wrong = |why: &str| Err(AppError::validation(why.to_string()));
        if raw.len() > LONGEST {
            return wrong("The address is too long.");
        }
        // Programs read these differently, which hides where one leads.
        if raw.contains(['\\', '\t', '\n', '\r', ' ']) {
            return wrong("The address has a character it cannot have.");
        }
        let Ok(url) = Url::parse(raw) else {
            return wrong("Enter the whole address, starting with https://.");
        };
        if self
            .test_receiver
            .as_ref()
            .is_some_and(|allowed| *allowed == url.origin().ascii_serialization())
        {
            return Ok(url);
        }
        if url.scheme() != "https" {
            return wrong("The address must start with https://.");
        }
        if !url.username().is_empty() || url.password().is_some() {
            return wrong("Leave the user name and password out of the address. Add a header.");
        }
        if url.port_or_known_default() != Some(443) {
            return wrong("The address must use the usual https port.");
        }
        if url.fragment().is_some() {
            return wrong("The address must have no # in it.");
        }
        match url.host() {
            Some(Host::Domain(name)) => {
                let name = name.trim_end_matches('.');
                if !name.contains('.') || name.ends_with(".localhost") {
                    return wrong("This address is not on the public internet.");
                }
                if self.own_host.as_deref().is_some_and(|own| {
                    name == own
                        || name
                            .strip_suffix(own)
                            .is_some_and(|rest| rest.ends_with('.'))
                }) {
                    return wrong("This is Kawave's own address. Enter the other application's.");
                }
            }
            Some(_) if host_ip(&url).is_some_and(is_public) => {}
            _ => return wrong("This address is not on the public internet."),
        }
        Ok(url)
    }
}

/// A name that leads into a private network.
#[derive(Debug)]
pub(crate) struct NotPublic;

impl std::fmt::Display for NotPublic {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the name leads to an address that is not public")
    }
}

impl std::error::Error for NotPublic {}

/// Looks names up for the webhook client. One private address among several
/// refuses the name: an honest receiver has none.
#[derive(Debug)]
pub(crate) struct PublicOnly;

pub(crate) fn all_public(found: Vec<SocketAddr>) -> Result<Vec<SocketAddr>, NotPublic> {
    if !found.is_empty() && found.iter().all(|address| is_public(address.ip())) {
        Ok(found)
    } else {
        Err(NotPublic)
    }
}

impl Resolve for PublicOnly {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let found: Vec<SocketAddr> =
                tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
            Ok(Box::new(all_public(found)?.into_iter()) as Addrs)
        })
    }
}

pub(crate) fn resolver() -> Arc<PublicOnly> {
    Arc::new(PublicOnly)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_public_internet_is_public() {
        for closed in [
            "0.0.0.0",
            "10.1.2.3",
            "100.64.0.1",
            "100.100.100.200",
            "127.0.0.1",
            "169.254.169.254",
            "172.16.0.1",
            "172.31.255.255",
            "192.0.0.192",
            "192.0.2.1",
            "192.88.99.1",
            "192.168.1.1",
            "198.18.0.1",
            "198.19.255.255",
            "198.51.100.1",
            "203.0.113.9",
            "224.0.0.1",
            "255.255.255.255",
            "::",
            "::1",
            "::ffff:10.0.0.1",
            "::ffff:169.254.169.254",
            "64:ff9b::a00:1",
            "64:ff9b:1::1",
            "100::1",
            "2001::1",
            "2001:db8::1",
            "2002:a00:1::1",
            "3fff::1",
            "5f00::1",
            "fc00::1",
            "fd00:ec2::254",
            "fe80::1",
            "fec0::1",
            "ff02::1",
        ] {
            assert!(!is_public(closed.parse().unwrap()), "{closed}");
        }
        for open in [
            "1.1.1.1",
            "100.63.255.255",
            "100.128.0.1",
            "172.15.0.1",
            "172.32.0.1",
            "198.17.255.255",
            "::ffff:1.1.1.1",
            "2606:4700:4700::1111",
            "2001:4860:4860::8888",
            "2a00:1450:4001::1",
        ] {
            assert!(is_public(open.parse().unwrap()), "{open}");
        }
    }

    #[test]
    fn one_private_answer_refuses_the_name() {
        let at = |ip: &str| SocketAddr::new(ip.parse().unwrap(), 0);
        assert!(all_public(vec![at("1.1.1.1"), at("2606:4700::1")]).is_ok());
        assert!(all_public(vec![at("1.1.1.1"), at("10.0.0.1")]).is_err());
        assert!(all_public(vec![]).is_err());
    }

    #[test]
    fn an_address_is_checked_before_it_is_saved_and_before_each_try() {
        let reach = Reach {
            own_host: Some("kawave.example".into()),
            test_receiver: None,
        };
        for good in [
            "https://hooks.zapier.com/hooks/catch/1/a/",
            "https://n8n.example.com/webhook/x?y=1",
            "https://notkawave.example/x",
            "https://1.1.1.1/x",
        ] {
            assert!(reach.checked(good).is_ok(), "{good}");
        }
        for bad in [
            "",
            "hooks.zapier.com/x",
            "http://hooks.zapier.com/x",
            "ftp://example.com/x",
            "https://user:pass@example.com/x",
            "https://example.com:8443/x",
            "https://example.com/x#y",
            "https://example.com\\@10.0.0.1/",
            "https://localhost/x",
            "https://a.localhost/x",
            "https://postgres/x",
            "https://127.0.0.1/x",
            "https://2130706433/x",
            "https://0x7f.1/x",
            "https://[::1]/x",
            "https://[::ffff:10.0.0.1]/x",
            "https://169.254.169.254/latest/meta-data",
            "https://kawave.example/api/v1/me",
            "https://KAWAVE.example./x",
            "https://app.kawave.example/x",
        ] {
            assert_eq!(reach.checked(bad).err().unwrap().status, 400, "{bad}");
        }
    }

    #[test]
    fn a_test_receiver_is_this_computer_only() {
        assert_eq!(
            test_receiver("http://127.0.0.1:15678/").as_deref(),
            Some("http://127.0.0.1:15678")
        );
        for no in [
            "http://10.0.0.1:80",
            "http://localhost:1",
            "https://example.com",
            "",
        ] {
            assert_eq!(test_receiver(no), None, "{no}");
        }
        let reach = Reach {
            own_host: None,
            test_receiver: test_receiver("http://127.0.0.1:15678"),
        };
        assert!(reach.checked("http://127.0.0.1:15678/webhook/x").is_ok());
        assert!(reach.checked("http://127.0.0.1:5432/").is_err());
        assert!(reach.checked("http://127.0.0.1/").is_err());
    }
}
