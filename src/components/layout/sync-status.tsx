"use client";
import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { confirmAction } from "@/components/ui/confirm";
import { useLanguage, type Label } from "@/i18n";
import { logout } from "@/lib/auth";
import { downloadText } from "@/lib/csv";
import {
  pendingBackup,
  pendingItems,
  resolveFromServer,
  skipFailedCommit,
  useSyncStatus,
} from "@/lib/sync";
import { notify } from "@/lib/toast";
import { AREA, cleanKey } from "./sync-areas";

/** Server refusals we can repeat in the reader's language. */
function refusal(error: string): Label | null {
  if (/do not have permission/i.test(error))
    return [
      "You do not have permission for this action.",
      "អ្នកគ្មានសិទ្ធិធ្វើសកម្មភាពនេះទេ។",
    ];
  if (/only pending adjustments and issues/i.test(error))
    return [
      "Only pending stock adjustments and stock issues can be edited. This document is already posted.",
      "គ្រាន់តែការកែតម្រូវស្តុក និងបញ្ចេញស្តុក ដែលនៅរង់ចាំ ទើបអាចកែបាន។ ឯកសារនេះបានបញ្ចូលស្តុករួចហើយ។",
    ];
  if (/posted returns cannot be edited/i.test(error))
    return [
      "A posted return cannot be changed. Create a correction instead.",
      "ការត្រឡប់ដែលបានរក្សាទុករួច មិនអាចកែបានទេ។ សូមបង្កើតការកែតម្រូវថ្មី។",
    ];
  if (/used by other records/i.test(error))
    return [
      "This record is used by other records and cannot be deleted.",
      "កំណត់ត្រានេះត្រូវបានប្រើដោយកំណត់ត្រាផ្សេង មិនអាចលុបបានទេ។",
    ];
  if (/sign in|session expired/i.test(error))
    return ["The server has ended this session.", "ម៉ាស៊ីនមេបានបញ្ចប់វគ្គចូលប្រើនេះ។"];
  return null;
}

/** Our own connection notices, in the reader's language. */
function connection(error: string): Label | null {
  if (/reconnecting/i.test(error))
    return [
      "Reconnecting to the server. No need to refresh the page.",
      "កំពុងភ្ជាប់ឡើងវិញ… មិនចាំបាច់ refresh ទេ។",
    ];
  if (/server|connection was interrupted|invalid response/i.test(error))
    return [
      "Server error. Changes are kept on this device and retried automatically.",
      "ម៉ាស៊ីនមេមានបញ្ហា។ ការកែប្រែរក្សាទុកក្នុងឧបករណ៍នេះ ហើយនឹងព្យាយាមម្ដងទៀតដោយស្វ័យប្រវត្តិ។",
    ];
  if (/working from this device|saved data/i.test(error))
    return [
      "Offline. Showing data saved on this device.",
      "ក្រៅបណ្ដាញ។ បង្ហាញទិន្នន័យដែលបានរក្សាទុកក្នុងឧបករណ៍នេះ។",
    ];
  if (/saved on this device/i.test(error))
    return [
      "No internet. Changes are saved on this device and sent when the connection returns.",
      "គ្មានអ៊ីនធឺណិត។ ការកែប្រែរក្សាទុកក្នុងឧបករណ៍នេះ ហើយនឹងផ្ញើពេលមានអ៊ីនធឺណិតវិញ។",
    ];
  if (/loading the other changes will retry/i.test(error))
    return [
      "Changes are saved. Loading the other changes will retry automatically.",
      "ការកែប្រែបានរក្សាទុកហើយ។ ការទាញការកែប្រែផ្សេងទៀតនឹងព្យាយាមម្ដងទៀតដោយស្វ័យប្រវត្តិ។",
    ];
  return null;
}

const OFFLINE_FALLBACK: Label = [
  "No internet. Changes are saved on this device and will retry when online.",
  "គ្មានអ៊ីនធឺណិត។ ការកែប្រែបានរក្សាទុកក្នុងឧបករណ៍នេះ ហើយនឹងព្យាយាមម្ដងទៀតពេលមានអ៊ីនធឺណិតវិញ។",
];
const SERVER_FALLBACK: Label = [
  "Server error. Changes are kept on this device and retried automatically.",
  "ម៉ាស៊ីនមេមានបញ្ហា។ ការកែប្រែរក្សាទុកក្នុងឧបករណ៍នេះ ហើយនឹងព្យាយាមម្ដងទៀតដោយស្វ័យប្រវត្តិ។",
];

const signedOut = (error: string) => /sign in|session expired/i.test(error);

/**
 * Two clearly different panels:
 * - a notice (blue) while changes wait or the connection is down: nothing is
 *   wrong, selling goes on;
 * - a blocker (red, or amber when signed out) when a change was refused: the
 *   work was not saved, and the only ways out are downloading it or loading
 *   the server version.
 */
export function SyncStatus() {
  const state = useSyncStatus();
  const { l } = useLanguage();
  // Let the cashier hide the "waiting for connection" notice; it comes back
  // when the status or the number of pending updates changes.
  const [dismissed, setDismissed] = useState(false);
  // A normal save finishes syncing in well under a second; showing the
  // waiting panel for that flash looks like a failure next to "saved". Only
  // reveal the (non-error) notice once the sync is still unresolved after a
  // short grace period. Errors and conflicts still show at once.
  const [delayed, setDelayed] = useState(false);
  const active = !["idle", "synced"].includes(state.status);
  const blocked = ["conflict", "error"].includes(state.status);
  useEffect(() => setDismissed(false), [state.status, state.pending]);
  useEffect(() => {
    if (!active || blocked) {
      setDelayed(false);
      return;
    }
    const timer = setTimeout(() => setDelayed(true), 2000);
    return () => clearTimeout(timer);
  }, [active, blocked]);
  useEffect(() => {
    if (
      blocked ||
      dismissed ||
      !active ||
      !delayed ||
      // Stay visible until the reconnect finishes so nobody refreshes by hand.
      state.status === "reconnecting"
    )
      return;
    const timer = window.setTimeout(() => setDismissed(true), 4500);
    return () => window.clearTimeout(timer);
  }, [blocked, dismissed, active, delayed, state.status, state.pending]);
  if (!active) return null;
  if (!blocked && (dismissed || !delayed)) return null;
  const expired = state.status === "error" && signedOut(state.error);
  const reason = blocked
    ? refusal(state.error)
    : (connection(state.error) ??
      (state.status === "offline"
        ? OFFLINE_FALLBACK
        : state.status === "server-error"
          ? SERVER_FALLBACK
          : null));
  const waiting = [
    ...new Set(
      pendingItems().flatMap((item) =>
        item.keys.map((key) => {
          const name = cleanKey(key);
          return AREA[name] ? l(AREA[name]) : name;
        }),
      ),
    ),
  ];
  const waitingLine = (
    <span>
      {state.pending} {l(["pending updates", "ការកែប្រែកំពុងរង់ចាំ"])}
      {waiting.length > 0 && ` · ${waiting.join(", ")}`}
    </span>
  );

  if (!blocked) {
    const label =
      state.status === "reconnecting"
        ? l([
            "Reconnecting… no need to refresh",
            "កំពុងភ្ជាប់ឡើងវិញ… មិនចាំបាច់ refresh ទេ",
          ])
        : state.status === "offline"
          ? l(["Offline", "ក្រៅបណ្ដាញ"])
          : state.status === "server-error"
            ? l([
                "Server error — retrying",
                "ម៉ាស៊ីនមេមានបញ្ហា — កំពុងព្យាយាមម្ដងទៀត",
              ])
            : l(["Saving…", "កំពុងរក្សាទុក…"]);
    return (
      <div
        className={`sync-notice ${state.status === "server-error" ? "server" : ""}`}
        role="status"
        title={reason ? l(reason) : undefined}
      >
        <div className="sync-pill">
          <span className="sync-panel-ico">
            <Icon name="info" size={13} />
          </span>
          <span className="sync-pill-text">
            {label}
            {state.pending > 0 &&
              ` · ${state.pending} ${l(["pending", "រង់ចាំ"])}`}
          </span>
          <button
            type="button"
            className="sync-pill-close"
            aria-label={l(["Close", "បិទ"])}
            onClick={() => setDismissed(true)}
          >
            ×
          </button>
        </div>
      </div>
    );
  }

  const loadServer = async () => {
    if (
      !(await confirmAction(
        l([
          "Load server data? The pending change will be discarded; keep the downloaded file if you need it.",
          "ទាញយកទិន្នន័យពីម៉ាស៊ីនមេ? ការកែប្រែរង់ចាំនឹងត្រូវបោះបង់។ បើត្រូវការ សូមរក្សាឯកសារដែលទាញយក។",
        ]),
      ))
    )
      return;
    try {
      await resolveFromServer();
      window.location.reload();
    } catch (error) {
      notify(String(error), "error");
    }
  };
  const download = () =>
    downloadText("choronai-pending.json", pendingBackup());
  const skipFailed = async () => {
    if (
      !(await confirmAction(
        l([
          "Skip the failed change and continue syncing the rest? Download a backup first if you may need it. A copy of the skipped change stays in this browser.",
          "រំលងការកែប្រែដែលបរាជ័យ ហើយបន្ត sync ការកែប្រែផ្សេងទៀត? សូមទាញយកឯកសារបម្រុងទុកជាមុនបើអ្នកប្រហែលជាត្រូវការវា។ ច្បាប់ចម្លងនៃការកែប្រែដែលរំលងនឹងរក្សាទុកក្នុង browser នេះ។",
        ]),
      ))
    )
      return;
    try {
      await skipFailedCommit();
    } catch (error) {
      notify(String(error), "error");
    }
  };

  return (
    <div className="sync-blocker">
      <div
        className={`sync-panel ${expired ? "warn" : "danger"}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sync-panel-title"
      >
        <strong id="sync-panel-title">
          <span className="sync-panel-ico">
            <Icon name="alert" size={15} />
          </span>
          {expired
            ? l(["Signed out", "ផុតកំណត់ការចូល"])
            : l(["Change not saved", "ការកែប្រែមិនបានរក្សាទុក"])}
        </strong>
        {!expired && (
          <>
            <b className="sync-reason">{reason ? l(reason) : state.error}</b>
            {reason && <small className="sync-raw">{state.error}</small>}
          </>
        )}
        <p>
          {expired
            ? l([
                "Sign in again to keep working. The work saved on this device stays.",
                "សូមចូលម្ដងទៀតដើម្បីបន្តធ្វើការ។ ការងារដែលរក្សាទុកក្នុងឧបករណ៍នេះនៅដដែល។",
              ])
            : l([
                "The server refused this change, so it was not applied. Download a copy if needed, skip it to continue with the other waiting changes, or load the server version to discard all pending work.",
                "ម៉ាស៊ីនមេមិនទទួលការកែប្រែនេះទេ ដូច្នេះវាមិនត្រូវបានអនុវត្តទេ។ សូមទាញយកវាទុកជាឯកសារបើចាំបាច់ រំលងវាដើម្បីបន្តការកែប្រែផ្សេងទៀត ឬទាញយកទិន្នន័យពីម៉ាស៊ីនមេដើម្បីបោះបង់ការងាររង់ចាំទាំងអស់។",
              ])}
        </p>
        {waitingLine}
        <div className="button-row">
          {expired ? (
            <>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  await logout();
                  window.location.assign("/login");
                }}
              >
                {l(["Sign in again", "ចូលម្ដងទៀត"])}
              </button>
              <button className="btn btn-default" onClick={download}>
                {l(["Download pending work", "ទាញយកការងាររង់ចាំ"])}
              </button>
            </>
          ) : (
            <>
              <button className="btn btn-primary" onClick={download}>
                {l(["Download pending work", "ទាញយកការងាររង់ចាំ"])}
              </button>
              <button
                className="btn btn-default"
                disabled={state.pending === 0}
                onClick={() => void skipFailed()}
              >
                {l(["Skip failed change", "រំលងការកែប្រែដែលបរាជ័យ"])}
              </button>
              <button
                className="btn btn-default"
                onClick={() => void loadServer()}
              >
                {l(["Load server version", "ទាញយកពីម៉ាស៊ីនមេ"])}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
