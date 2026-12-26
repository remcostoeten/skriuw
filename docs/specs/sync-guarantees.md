# Sync guarantees

What Skriuw sync promises, what it does not, and the test that proves each
promise. It summarises the [sync master plan](cloud-sync-master.md), the
[convergence contract](sync-convergence-v1.md) and ADR-0026, 0037, 0043 and
0059, and adds no behaviour of its own. `tools/scripts/check-sync-guarantees.sh`
fails when a test named here no longer exists.

## Guarantees

| Guarantee | Test |
| --- | --- |
| Without an account, nothing is sent over the network | `local_only_mode_performs_no_network_calls` |
| Editing never waits for the network | `local_commits_complete_while_the_transport_is_blocked` |
| Offline edits survive a restart and upload later | `offline_edits_commit_locally_and_upload_after_restart` |
| A lost acknowledgement never applies an operation twice | `ack_loss_retries_idempotently_without_duplicating_the_log` |
| Redelivered operations change nothing | `duplicate_remote_delivery_is_idempotent_across_restart` |
| A gap in the log is refused as a whole | `remote_sequence_gap_rolls_back_the_complete_pull_batch` |
| Two offline devices converge, whichever reconnects first | `two_offline_editors_converge_when_a_reconnects_first` |
| The browser and desktop reach the same state | `browser_and_native_devices_converge_identically` |
| A body that loses a concurrent edit is kept in history | `an_unpushed_local_edit_wins_over_an_incoming_write_and_preserves_it` |
| Edits to a trashed note survive restoring it | `edit_of_trashed_note_applies_and_survives_restore` |
| A purged record is never resurrected | `purge_creates_terminal_tombstones_and_blocks_resurrection` |
| A change that cannot upload is listed, not dropped | `recovery_view_names_the_blocked_target_and_cause` |
| A full cloud keeps changes queued | `a_full_cloud_keeps_changes_queued_and_uploads_them_once_there_is_room` |
| Signing out keeps unsent work | `logout_pauses_sync_and_preserves_pending_work` |
| A device that fell behind rebuilds from a checkpoint | `a_device_offline_beyond_the_compaction_horizon_rehydrates_from_the_checkpoint` |
| Images arrive with verified bytes | `attached_images_converge_with_verified_asset_bytes_on_a_second_device` |
| A newer operation kind does not stop older devices | `an_unknown_operation_does_not_stop_later_operations` |
| With encryption on, the server reads nothing | `two_devices_converge_with_encryption_on_and_the_service_reads_nothing` |
| A device without the key never sends plaintext to an encrypted workspace | `a_keyless_device_with_pending_ops_never_sends_plaintext_to_an_encrypted_workspace` |
| Tampered ciphertext is refused | `tampered_ciphertext_is_refused_rather_than_applied` |
| A wrong recovery code changes nothing | `a_wrong_recovery_code_fails_loudly_and_changes_nothing` |

## Known divergences

Devices can end up different in these cases. Each has a test that pins the
current behaviour.

| Case | Test |
| --- | --- |
| Two concurrent moves of siblings can leave a different order | `sibling_order_of_two_concurrent_moves_diverges` |
| Two moves that together form a cycle | `two_moves_that_form_a_cycle_diverge` |
| Reordering properties while another device adds one | `a_reorder_next_to_a_new_property_diverges` |
| Detaching a task while another device edits its note can keep two titles | `a_detach_next_to_a_body_edit_can_keep_two_titles` |

## Not guaranteed

- **No merging inside a note.** The later write in server order wins, and the
  other body is kept in history on the device that wrote it.
- **No server-side search** or any other server-side reading of notes. With
  encryption on the server cannot read them.
- **Encryption is opt-in.** With it off, content is encrypted in transit and
  readable by the server.
- **Locked notes use a separate key** from sync encryption
  ([ADR-0044](../adr/0044-locked-notes.md)). The recovery code for one does not
  open the other.
- **Public links are not sync** and are not end-to-end encrypted.
- **No delivery deadline.** Changes upload when the device runs and can reach the
  server.
- **Not a backup.** Deleting on one device deletes on all of them; use backups
  and exports.
