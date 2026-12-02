#[path = "shared/parity_hash.rs"]
mod parity_hash;

#[test]
fn the_corpus_hash_is_the_same_on_every_target() {
    let hash: String = parity_hash::parity_hash()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    println!("{hash}");
    let expected = include_str!("../../../__tests__/fixtures/recurrence/parity.sha256");
    assert_eq!(hash, expected.trim());
}
