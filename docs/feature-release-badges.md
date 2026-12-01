# NEW feature badge release

Configuration: `src/config/featureReleases.ts`.

Local development previews Calendar, Departments, and Settings badges. Production ignores entries whose `releasedAt` is `null`. During an explicitly approved production release, set `releasedAt` for each approved feature to its fixed ISO timestamp, then deploy the updated frontend. Keep the `releaseId` and timestamp unchanged in later builds. Change `releaseId` only when intentionally announcing a significant new release. Do not activate timestamps for unrelated deployments.

The first authorized, visible presentation is saved per account, feature, release, and environment in browser-local storage. The badge stays for that Asia/Manila calendar day and expires at the next Philippine midnight. Sign-out and Reset Preferences retain this history. Local tracking does not synchronize between browsers or devices; clearing browser storage restarts it. Designated shared accounts using one browser share badge history.
