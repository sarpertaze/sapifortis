# Sapifortis Sync v1 · Windows wire format

**Manual operation only.** Sapifortis uses a user-selected directory on local storage, a USB drive, OneDrive or Google Drive for desktop. Each PC requires its own explicit transfer request. A restart, new bookmark, network change, window focus or pending checkpoint never authorizes another run. Sapifortis does not use a provider API, scheduled transfer, folder watcher, background sync or rented service.

The desktop storage client may independently copy files in the selected directory according to its own settings. Sapifortis can verify an encrypted file on the local filesystem only. That does not establish upload, availability on a second PC or import there. Check the desktop client's progress before switching PCs. Existing storage limits still apply.

## Password-protected profile archives in 1.2.3

The new standalone .7z file contains Sapifortis.sfp with a version marker, salt and encrypted profile data. The archive requires the same password for preview and restore. A merge updates the linked file after preview and revision checks. The Drive option discovers the local desktop folder only when requested. A password change re-encrypts the same profile image. The desktop 7-Zip program must be installed in the standard 64-bit Windows location. Automatic snapshots stay in ProfileArchives and exclude passwords, form information and PDFs. The linked-folder format below remains available for existing profiles.

## Local versions

A linked profile can write encrypted snapshots to a separate managed directory under LocalProfiles. Its independent writer reuses unchanged encrypted records. Periodic saves and shutdown only affect local history. They never open the provider store or advance its sync checkpoints. The latest snapshot and up to nine predecessors are retained. Restoring a category requires a new preview check and records a local edit for the next explicit transfer.

## Manual web file

On Windows the user can instead bind a local `.sapisync` file. The provider labels are `googleWeb` and `microsoftWeb`. Use the same label on both machines. Each inner envelope authenticates its provider in the folder-v1 context. These files are distinct from desktop folder vaults. The browser opens the chosen storage website on request. The user uploads and downloads the file separately.

On explicit enrollment, a single .sapikey beside the selected local file may be used after authenticating its index. Ambiguous or unmatched keys require manual selection. Keep raw recovery files outside cloud-backed folders.

The file begins with ASCII `SFW1` and a four-byte unsigned little-endian length followed by a sealed index using context `sapifortis/web-file/index/v1`. The index is an array of up to 256 entries, each containing a validated vault object name, byte size and SHA-256 hex digest under `name`, `size` and `version`. Sealed object bytes follow in order. Reject duplicates, trailing bytes, unexpected names, wrong keys and digest mismatches. The entire file is limited to 64 MiB. No archive paths are extracted. The preview digest also binds the exact input file contents. Each confirmed local update replaces the selected file via a temporary file in the same directory. Earlier encrypted categories may remain present after deselection.

## Actors and trust

Each browser profile binds a user-selected directory, a storage label (`local`, `google` or `microsoft`) and a vault. Each installation must have a distinct stable writer ID. Never reuse a writer ID on a second PC or transfer its SQLite databases. Absolute paths may differ between machines. The encoded vault identity comes from the user's recovery key. There is no remote account identity in this protocol. The user must choose the correct directory and storage label on both machines.

A person or service with access to this folder can observe filenames, category, pseudonymous vault and device IDs, counts, sizes, versions and timing. Files can be deleted, hidden or replaced with earlier valid copies. The application cannot guarantee freshness to a new device with no trusted checkpoint. Any trusted device with a vault key can produce authenticated objects. The format supplies shared-key authentication and confidentiality, with no per-author signature or protection against a compromised enrolled device.

The synthetic vector and the independent Web Crypto reader in [sync-engine.test.ts](../tests/services/sync-engine.test.ts) exercise encoding. Neither test establishes a real desktop client transfer or Android support.

## Enrollment and recovery

1. Generate 32 random bytes locally. The encoded key is canonical unpadded base64url, exactly 43 characters. The vault ID is the first 32 lowercase hex characters of SHA-256 over UTF-8 `Sapifortis Sync v1/vault/` followed by the raw 32 bytes.
2. Protect the working key with Windows secure storage. The separate portable recovery file uses UTF-8 JSON in the form `{"format":"sapifortis-key-v1","key":"<43-character key>"}` with extension `.sapikey`. **This file contains the secret itself.** Keep it offline on protected storage. Never save it in any cloud-backed directory, source tree, chat or a diagnostic attachment.
3. For local transfers, safely eject the storage medium after a successful write and attach it to the second PC. Keep its recovery key separate. For desktop storage clients, wait until the encrypted files are available locally on the other PC. Choose the corresponding directory on that PC and import the recovery material separately. Authenticate the enrollment marker before trusting the vault. Preview selected categories and conflicts before the first write.
4. Losing every working key and recovery copy makes encrypted files unrecoverable. Disconnecting a PC cannot erase already copied files or data. After key exposure, use a new vault and key and review folder access and old copies separately.

## Local folder object

Each writer owns one independent file per category. The format is `sf1-{vaultId}-{deviceUUID}-{category}.bin`. The category file contains an encrypted snapshot. A change can replace the writer's category snapshot. This implementation does not send a single combined profile file or promise per-record bandwidth. Keep filesystem observations and cryptographic revisions distinct. Reject duplicate filenames, a missing previously observed object or an unexpected regression. A missing object must never become a record deletion.

The associated context is the exact compact UTF-8 JSON string produced by `JSON.stringify(["sapifortis",1,provider,"folder-v1",filename])`. Derive this string from the selected trusted profile binding and expected file name. Do not use unauthenticated object contents for routing.

| Byte range | Encoding |
|---|---|
| 0 to 3 | ASCII `SFS1` |
| 4 to 35 | Fresh random 32-byte salt |
| 36 to 47 | Fresh random 12-byte nonce |
| 48 through the byte before the tag | AES-256-GCM ciphertext |
| Last 16 bytes | 128-bit authentication tag |

Derive a 32-byte object key with HKDF-SHA-256 using raw vault key bytes as input key material, the header salt, and UTF-8 `Sapifortis Sync v1/AES-256-GCM` as info. Authenticate the 48-byte header followed by the context bytes as additional authenticated data. Compress the UTF-8 JSON using raw DEFLATE before encryption. Validate the tag before inflation. Reject malformed UTF-8, unsupported schema, excessive output or malformed JSON. The Windows folder transport caps encrypted files at 16 MiB each. The engine separately caps expanded plaintext at 64 MiB. Exhaustion must surface as a sync error without truncating local records.

The outer plaintext object is `{"revision":1,"data":...}`. The revision is a positive safe integer for the writer's file. The `vault` marker has data `{"vault":"<vaultId>"}`. The `tabs` file carries a per-device array of sanitized `{title,url}` objects. Record categories carry snapshots as below. No session cookies, executable content, bearer tokens or private tabs belong here.

## Record schema

The following abbreviated synthetic snapshot shows a live record and a tombstone. Normal device and bookmark IDs are UUIDs.

```json
{
  "version": 1,
  "collection": "bookmarks",
  "device": "A",
  "records": [
    {
      "id": "b",
      "clock": [["A", 1], ["B", 1]],
      "value": {"kind": "bookmark", "title": "Demo", "url": "https://example.invalid/", "folder": "Research", "createdAt": 1}
    },
    {"id": "c", "clock": [["A", 2]], "value": null}
  ]
}
```

| Collection | Record identity | Value |
|---|---|---|
| `zoom` | SHA-256 of the web origin or `file:` plus the lowercase local pathname | A single integer `level` from 50 through 250. Update both PCs before enabling this category. |
| `bookmarks` | Stable bookmark or folder UUID | `kind` is `bookmark` or `folder`. Common fields are `title`, `createdAt` and optional parent UUID `parent`. A bookmark also has `url` and `folder`. Preserve nesting. |
| `history` | SHA-256 of the sanitized URL | `url`, `title`, `visitedAt`. Exclude transient queries and fragments. |
| `passwords` | SHA-256 of compact UTF-8 JSON array `[origin,username]` | `origin`, `username`, `password`. Preserve exact password text. |
| `addresses` | Stable address UUID | `name`, `email`, `telephone`, `streetAddress`, `addressLevel2`, `addressLevel1`, `postalCode`, `country`. |
| `appearance` | `theme` | Portable theme name, for example `{"theme":"midnight"}`. |

Hashes are lowercase hex. Timestamps are integer Unix milliseconds. Record IDs must be unique in a snapshot. Independent local UUIDs remain distinct even for matching titles. Capacity, URL, folder hierarchy and type-specific validations run in the corresponding storage adapter. A reserved category name does not establish support for a live store.

## Reconciliation and commit

- Each record has a vector of unique writer IDs and positive safe integer counters, sorted by writer ID. Compare componentwise with absent counters equal to zero. Increment the local component on an actual local edit. A local removal increments its clock and sets `value` to null. Keep deletion markers so a stale peer cannot resurrect a deleted version.
- Remove dominated versions. Concurrent identical values combine using the componentwise maximum. A divergent payload at identical clocks is a fork and stops the merge. An exception is the history retention marker below.
- For ordinary concurrent differences, return a conflict count and a provisional projection. A preview must never be committed. Preserve encrypted inputs for explicit resolution on unchanged inputs. Choosing local or remote applies to the disputed rows of that category only. Increment the resolving device's counter after joining the disputed clocks. More than two incompatible values or no identifiable local candidate require intervention on a device holding a candidate. The engine refuses an ambiguous choice.
- For concurrent history, an intentional deletion prevails. Otherwise prefer the largest `visitedAt`, breaking equal-time ties by ascending normalized JSON. Keep the newest 5,000 visible records, breaking equal-time ties by ascending record ID. Mark eviction with `expired:true` and `value:null` at the existing clock. A concurrent actual revisit survives this marker. The engine infers local evictions from an at-capacity store and its oldest retained time and ID. A missing previously projected row outside that rule is treated as an intentional deletion.
- Persist the merged encrypted checkpoint and pending flag with the local mutation. Acknowledge only the exact pending bytes after a verified local write and readback. Keep unfinished work across restarts and retry only on an explicit user request. Unchanged snapshots need no re-encryption or rewrite unless a prior write remains pending. Reconcile by ID, independent of display order.
- Schema v1 bounds a category at 100,000 retained entries including deletion and eviction markers, and a vector at 256 actors. It does not garbage-collect old tombstones. A future compaction format must protect offline peers against resurrection.

## Portability fixture

The following public test material is deterministic and strictly synthetic. It tests only envelope interoperability. The context is a fixture string instead of a folder-v1 binding.

```text
key        AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8
vaultId    c6fc90d4204f4fe3aec41aeb1a35fbb4
context    interoperability-fixture/1
plaintext  {"version":1,"collection":"bookmarks","device":"A","records":[]}
base64url  U0ZTMSAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4_QEFCQ0RFRkdISUpLL24qmrWbajvjDpqP0nYp1QVZ1JMjhGRXwIPE51ayKg6zf9w8J1aZ8AsI6ogs-OGBqc_nAEH82MfhXHOJ-qMjwCyrD8_gqVbbwn4VN2Ml
```

A future Android reader should verify this fixture first, then a full folder-v1 synthetic file. Use an unpadded URL-safe Base64 codec, compact JSON with the same escaping, raw DEFLATE inflation, and AES-GCM with the tag appended. Verify canonical URL and username handling against Windows fixtures. Use independent Android secure storage. Windows credential blobs, profile files and device IDs must never be reused.
