# Business master data: sources, licences and refresh (P4-06)

Owner: Vaibhav. Decision of 2026-11-30 (option D): pincodes come from India Post's official file and IFSC codes from Razorpay's
published release, which is built from RBI's lists. Both are converted by `tools/build-master-seed.ts` and loaded into
`app.master_data_item`; the forms read them only through `/v1/masters`. No npm data package and no runtime third-party API is used.

## Sources

| List     | Source                                                                                                                                                | Licence                                                                                     | Refresh                                             |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Pincodes | Department of Posts, "All India Pincode Directory", Open Government Data Platform India (data.gov.in). Download needs a data.gov.in login.            | Government Open Data License – India (GODL-India): commercial use allowed with attribution. | Monthly upstream; we refresh quarterly.             |
| IFSC     | Razorpay `ifsc` release asset `IFSC.csv` (github.com/razorpay/ifsc/releases), generated from RBI's NEFT and RTGS IFSC lists and NPCI's ACH bank list. | Dataset in the public domain (code MIT).                                                    | Upstream follows RBI updates; we refresh quarterly. |

Attribution to show where the pincode list is used (product about page and lender-facing documentation):

> Pincode data: Department of Posts, Ministry of Communications, Government of India — All India Pincode Directory, published through
> the Open Government Data Platform India, licensed under the Government Open Data License – India.

Before the first production load, confirm the GODL-India terms against the gazette notification on data.gov.in.

## Loads

| Date       | List     | Source file                                                                         | SHA-256                                                            | Values  | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Hosted                                                                                                                                                                                                                                                                                                                                              |
| ---------- | -------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-30 | IFSC     | Razorpay v2.0.62 `IFSC.csv`                                                         | `f03870a0ecb06f6c7606c90e4743fc63f9111f088a7175b871c2516bdb8f468e` | 183,213 | 1,035 rows without a bank name are kept and flagged (`bankNameMissing`, label "Bank name not published"); 1 row without a branch rejected. Rehearsed locally: 8 s first load, second load changes nothing, lookup 20 ms, about 101 MB.                                                                                                                                                                                                                                                                                                                                | **Loaded 2026-11-30** with owner approval: snapshot `dsa_backup.master_data_item_pre_ifsc_20261130` (73 rows); 63 parts of about 1 MB; after: 183,213 IFSC rows, 1,035 flagged, the 73 earlier rows unchanged, database 30 MB → 130 MB. Files in `~/dsa-backups/ifsc-20261130/`.                                                                    |
| 2026-11-30 | Pincodes | India Post `All_India_Pincode_Directory.csv` (data.gov.in, downloaded by the owner) | `701ee84ba125a914e7ffc979c0308b3a041b8adffa85ec9d5f4e0579ecf062e5` | 19,586  | 165,627 post-office rows. 1,258 pincodes span several districts and 52 several states: all are kept (`districts`, `states`), the label names them all, and `district` / `state` are set only when there is exactly one, so forms never fill a guessed place. 715 rows have no district (left empty). Cross-check: devzoy/indian-pincode snapshot 2025.10.03 reports 19,586 pincodes, 165,625 offices, ~52 cross-state pincodes and 715 rows with a missing value. Rehearsed locally: 0.7 s, second load changes nothing, "411" search 27 ms returns Pune, about 7 MB. | **Loaded 2026-11-30** with owner approval: snapshot `dsa_backup.master_data_item_pre_pincodes_20261130` (the 4 sample pincodes); 8 parts of about 1 MB; after: 19,586 pincodes (18,228 with a single district), IFSC and the constitution and property-type lists unchanged, database 130 MB → 139 MB. Files in `~/dsa-backups/pincodes-20261130/`. |

## How to refresh

1. Download the new files into a fresh folder outside the repository. Record the release or download date.
2. `npx tsx tools/build-master-seed.ts --pincodes <pincodes.csv> --ifsc <IFSC.csv> --out <seed.sql>`. It prints rows read, values
   written, every rejection and flag by reason, and each file's SHA-256 (also written at the top of the SQL).
3. Rehearse the SQL on a local or throwaway database; run it twice: the second run must change nothing.
4. Hosted, with owner approval: snapshot (`dsa_backup.master_data_item_pre_<date>`), apply the SQL, check the counts, then add a row
   to the table above. `supabase db query --linked` refuses a request over about 1 MB (HTTP 413), so split the file at its
   `INSERT INTO` statements into parts of three statements, each wrapped in its own `BEGIN;` / `COMMIT;`, with the size guard as the
   first part. Every part is idempotent, so a part that fails is simply run again. The SQL refuses on its own to shrink an imported list below 90 percent of its current size, so a truncated
   download never reaches the forms.
5. Values that left the source are not deleted; retire them from the platform console so old records keep their label.
