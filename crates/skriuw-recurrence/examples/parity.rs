#[path = "../tests/shared/parity_hash.rs"]
mod parity_hash;

/// One byte of the corpus hash, so a host needs no memory access to read it.
#[unsafe(no_mangle)]
pub extern "C" fn parity_byte(index: usize) -> u32 {
    parity_hash::parity_hash()
        .get(index)
        .map_or(u32::MAX, |byte| u32::from(*byte))
}
