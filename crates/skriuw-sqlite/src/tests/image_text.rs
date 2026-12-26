use super::*;

#[test]
fn image_text_is_searchable_until_the_note_is_locked() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    storage
        .apply_operations(&[
            create_note("receipt"),
            attach_image("img-1", "receipt", 'a'),
        ])
        .expect("seed");
    let hash = "a".repeat(64);
    assert_eq!(storage.pending_image_text().expect("pending").len(), 1);

    storage
        .save_image_text(&hash, "Zanzibar ferry ticket")
        .expect("save");
    assert!(storage.pending_image_text().expect("pending").is_empty());
    let hits = storage.search("zanzibar", 10).expect("search");
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].note_id, "receipt");
    assert!(hits[0].snippet.contains("<mark>"), "{}", hits[0].snippet);

    storage
        .configure_note_lock(
            ConfigureNoteLockRequest {
                kind: NoteLockKind::Pin,
                secret: "2468".into(),
                hint: None,
                entropy: vec![7; NOTE_LOCK_CONFIGURE_ENTROPY_BYTES],
            },
            10,
        )
        .expect("configure note lock");
    storage
        .apply_operations(&[op(WorkspaceOperation::SetNodeLocked {
            id: "receipt".into(),
            locked: true,
            at: 20,
        })])
        .expect("lock note");
    assert!(storage.search("zanzibar", 10).expect("search").is_empty());
    assert!(storage.pending_image_text().expect("pending").is_empty());

    storage
        .save_image_text(&hash, "Zanzibar ferry ticket")
        .expect("a late save is ignored");
    assert!(storage.search("zanzibar", 10).expect("search").is_empty());
}
