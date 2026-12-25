use mappd_formats::zip::{ZipFailure, ZipInput, ZipLimits, ZipMethod, open_zip, write_zip};

const PROJECT_LIMITS: ZipLimits = ZipLimits {
    file_bytes: 1_073_741_824,
    entries: 100_000,
    entry_bytes: 536_870_912,
    total_bytes: 2_147_483_648,
};

fn png() -> Vec<u8> {
    let mut bytes = vec![0u8; 33];
    bytes[..24].copy_from_slice(&[
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0,
        0, 2, 0, 0, 0, 3,
    ]);
    bytes
}

fn failure(bytes: &[u8]) -> ZipFailure {
    match open_zip(bytes, PROJECT_LIMITS) {
        Ok(archive) => archive
            .entries()
            .iter()
            .find_map(|entry| archive.read(entry).err())
            .map(|error| error.reason)
            .expect("a failure"),
        Err(error) => error.reason,
    }
}

#[test]
fn keeps_names_order_and_bytes_through_a_round_trip() {
    let json = br#"{"kind":"mappd-project","format":1}"#.repeat(40);
    let image = png();
    let zip = write_zip(&[
        ZipInput {
            name: "mappd.json",
            data: &json,
            method: ZipMethod::Deflate,
        },
        ZipInput {
            name: "images/ab.png",
            data: &image,
            method: ZipMethod::Store,
        },
        ZipInput {
            name: "empty.jsonl",
            data: b"",
            method: ZipMethod::Deflate,
        },
    ])
    .unwrap();
    let archive = open_zip(&zip, PROJECT_LIMITS).unwrap();
    let names: Vec<&str> = archive
        .entries()
        .iter()
        .map(|entry| entry.name.as_str())
        .collect();
    assert_eq!(names, ["mappd.json", "images/ab.png", "empty.jsonl"]);
    assert_eq!(
        archive.read(archive.entry("mappd.json").unwrap()).unwrap(),
        json
    );
    assert_eq!(
        archive
            .read(archive.entry("images/ab.png").unwrap())
            .unwrap(),
        image
    );
    assert_eq!(
        archive.read(archive.entry("empty.jsonl").unwrap()).unwrap(),
        b""
    );
    assert!(archive.entry("missing").is_none());
    let stored = archive.entry("images/ab.png").unwrap();
    assert_eq!((stored.method, stored.packed, stored.size), (0, 33, 33));
    assert_eq!(archive.entry("mappd.json").unwrap().method, 8);
}

#[test]
fn writes_fixed_headers() {
    let zip = write_zip(&[ZipInput {
        name: "a.txt",
        data: b"hi",
        method: ZipMethod::Store,
    }])
    .unwrap();
    let mut expected: Vec<u8> = Vec::new();
    expected.extend_from_slice(&[
        0x50, 0x4b, 0x03, 0x04, 20, 0, 0x00, 0x08, 0, 0, 0, 0, 0x21, 0,
    ]);
    expected.extend_from_slice(&crc32fast::hash(b"hi").to_le_bytes());
    expected.extend_from_slice(&[2, 0, 0, 0, 2, 0, 0, 0, 5, 0, 0, 0]);
    expected.extend_from_slice(b"a.txthi");
    expected.extend_from_slice(&[
        0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0x00, 0x08, 0, 0, 0, 0, 0x21, 0,
    ]);
    expected.extend_from_slice(&crc32fast::hash(b"hi").to_le_bytes());
    expected.extend_from_slice(&[2, 0, 0, 0, 2, 0, 0, 0, 5, 0]);
    expected.extend_from_slice(&[0; 12]);
    expected.extend_from_slice(&[0, 0, 0, 0]);
    expected.extend_from_slice(b"a.txt");
    expected.extend_from_slice(&[
        0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 1, 0, 1, 0, 51, 0, 0, 0, 37, 0, 0, 0, 0, 0,
    ]);
    assert_eq!(zip, expected);
}

#[test]
fn rejects_a_changed_stored_entry_by_its_crc() {
    let json = b"{}".to_vec();
    let image = png();
    let mut zip = write_zip(&[
        ZipInput {
            name: "mappd.json",
            data: &json,
            method: ZipMethod::Deflate,
        },
        ZipInput {
            name: "images/ab.png",
            data: &image,
            method: ZipMethod::Store,
        },
    ])
    .unwrap();
    let at = zip.windows(4).position(|window| window == b"IHDR").unwrap();
    zip[at + 15] = 7;
    let error = open_zip(&zip, PROJECT_LIMITS)
        .map(|archive| {
            archive
                .read(archive.entry("images/ab.png").unwrap())
                .unwrap_err()
        })
        .unwrap();
    assert_eq!(error.reason, ZipFailure::Crc);
    assert_eq!(error.detail, "images/ab.png");
}

#[test]
fn rejects_an_entry_that_unpacks_past_its_size() {
    let zeros = vec![0u8; 4096];
    let mut bomb = write_zip(&[ZipInput {
        name: "mappd.json",
        data: &zeros,
        method: ZipMethod::Deflate,
    }])
    .unwrap();
    let central = bomb.len() - 22 - (46 + "mappd.json".len());
    bomb[central + 24..central + 28].copy_from_slice(&16u32.to_le_bytes());
    let archive = open_zip(&bomb, PROJECT_LIMITS).unwrap();
    let error = archive.read(&archive.entries()[0]).unwrap_err();
    assert_eq!(error.reason, ZipFailure::TooBig);
    assert_eq!(error.detail, "entry unpacks past its size");
}

#[test]
fn rejects_duplicate_entry_names() {
    let one = b"{}";
    let zip = write_zip(&[
        ZipInput {
            name: "mappd.json",
            data: one,
            method: ZipMethod::Store,
        },
        ZipInput {
            name: "mappd.json",
            data: one,
            method: ZipMethod::Store,
        },
    ])
    .unwrap();
    assert_eq!(failure(&zip), ZipFailure::Duplicate);
}

#[test]
fn rejects_bytes_that_are_not_a_zip() {
    assert_eq!(failure(&[0u8; 64]), ZipFailure::NotZip);
    let short = open_zip(&[0u8; 10], PROJECT_LIMITS).err().unwrap();
    assert_eq!(
        (short.reason, short.detail.as_str()),
        (ZipFailure::NotZip, "file too short")
    );
    let end = open_zip(&[0u8; 64], PROJECT_LIMITS).err().unwrap();
    assert_eq!(end.detail, "no end record");
}

#[test]
fn applies_the_limits() {
    let data = vec![1u8; 100];
    let zip = write_zip(&[
        ZipInput {
            name: "a",
            data: &data,
            method: ZipMethod::Store,
        },
        ZipInput {
            name: "b",
            data: &data,
            method: ZipMethod::Store,
        },
    ])
    .unwrap();
    let open = |limits: ZipLimits| {
        open_zip(&zip, limits)
            .err()
            .map(|error| (error.reason, error.detail))
    };
    let wide = ZipLimits {
        file_bytes: 10_000,
        entries: 10,
        entry_bytes: 1000,
        total_bytes: 1000,
    };
    assert_eq!(open(wide), None);
    assert_eq!(
        open(ZipLimits {
            file_bytes: 50,
            ..wide
        }),
        Some((ZipFailure::TooBig, format!("file is {} bytes", zip.len())))
    );
    assert_eq!(
        open(ZipLimits { entries: 1, ..wide }),
        Some((ZipFailure::TooMany, "2 entries".into()))
    );
    assert_eq!(
        open(ZipLimits {
            entry_bytes: 99,
            ..wide
        }),
        Some((ZipFailure::TooBig, "a is 100 bytes".into()))
    );
    assert_eq!(
        open(ZipLimits {
            total_bytes: 150,
            ..wide
        }),
        Some((ZipFailure::TooBig, "archive unpacks too big".into()))
    );
}

#[test]
fn skips_folders_and_mac_metadata() {
    let zip = write_zip(&[
        ZipInput {
            name: "images/",
            data: b"",
            method: ZipMethod::Store,
        },
        ZipInput {
            name: "__MACOSX/a",
            data: b"x",
            method: ZipMethod::Store,
        },
        ZipInput {
            name: "a",
            data: b"x",
            method: ZipMethod::Store,
        },
    ])
    .unwrap();
    let archive = open_zip(&zip, PROJECT_LIMITS).unwrap();
    let names: Vec<&str> = archive
        .entries()
        .iter()
        .map(|entry| entry.name.as_str())
        .collect();
    assert_eq!(names, ["a"]);
}

#[test]
fn rejects_encrypted_and_unknown_methods() {
    let zip = write_zip(&[ZipInput {
        name: "a",
        data: b"x",
        method: ZipMethod::Store,
    }])
    .unwrap();
    let central = zip.len() - 22 - 47;
    let mut locked = zip.clone();
    locked[central + 8] |= 1;
    assert_eq!(failure(&locked), ZipFailure::Encrypted);
    let mut odd = zip.clone();
    odd[central + 10] = 12;
    let error = open_zip(&odd, PROJECT_LIMITS).err().unwrap();
    assert_eq!(
        (error.reason, error.detail.as_str()),
        (ZipFailure::Method, "a uses method 12")
    );
}

#[test]
fn finds_each_of_many_entries_by_name_quickly() {
    let names: Vec<String> = (0..60_000).map(|i| format!("assets/{i:064x}")).collect();
    let inputs: Vec<ZipInput<'_>> = names
        .iter()
        .map(|name| ZipInput {
            name,
            data: b"x",
            method: ZipMethod::Store,
        })
        .collect();
    let zip = write_zip(&inputs).unwrap();
    let archive = open_zip(&zip, PROJECT_LIMITS).unwrap();
    let start = std::time::Instant::now();
    let found = names
        .iter()
        .rev()
        .filter(|name| {
            archive
                .entry(name)
                .is_some_and(|entry| &entry.name == *name)
        })
        .count();
    let spent = start.elapsed();
    assert_eq!(found, names.len());
    let scale = if cfg!(debug_assertions) { 10 } else { 1 };
    assert!(spent < std::time::Duration::from_millis(100) * scale);
}
