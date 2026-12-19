"use client";
import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { confirmAction } from "@/components/ui/confirm";
import { useLanguage, type Label } from "@/i18n";
import { logout } from "@/lib/auth";
import { downloadText } from "@/lib/csv";
import {
  flush,
  pendingBackup,
  pendingItems,
  resolveFromServer,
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
  if (/server is not answering/i.test(error))
    return [
      "The server is not answering. Changes are kept and sent automatically.",
      "ម៉ាស៊ីនមេមិនឆ្លើយតប។ ការកែប្រែនៅរក្សាទុក ហើយនឹងផ្ញើដោយស្វ័យប្រវត្តិ។",
    ];
  if (/saved on this device/i.test(error))
    return [
      "No internet. Changes are saved on this device and sent when the connection returns.",
      "គ្មានអ៊ីនធឺណិត។ ការកែប្រែរក្សាទុកក្នុងឧបករណ៍នេះ ហើយនឹងផ្ញើពេលមានអ៊ីនធឺណិតវិញ។",
    ];
  return null;
}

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
  useEffect(() => setDismissed(false), [state.status, state.pending]);
  if (["idle", "synced"].includes(state.status)) return null;
  const blocked = ["conflict", "error"].includes(state.status);
  if (!blocked && dismissed) return null;
  const expired = state.status === "error" && signedOut(state.error);
  const reason = blocked ? refusal(state.error) : connection(state.error);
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

  return (
    <div className={blocked ? "sync-blocker" : "sync-notice"}>
      <div
        className={`sync-panel ${expired ? "warn" : blocked ? "danger" : "info"}`}
        role={blocked ? "alertdialog" : "status"}
        aria-modal={blocked || undefined}
        aria-labelledby="sync-panel-title"
      >
        {!blocked && (
          <button
            type="button"
            className="sync-close"
            aria-label={l(["Close", "បិទ"])}
            onClick={() => setDismissed(true)}
          >
            ×
          </button>
        )}
        <strong id="sync-panel-title">
          <span className="sync-panel-ico">
            <Icon name={blocked ? "alert" : "info"} size={15} />
          </span>
          {expired
            ? l(["Signed out", "ផុតកំណត់ការចូល"])
            : blocked
              ? l(["Change not saved", "ការកែប្រែមិនបានរក្សាទុក"])
              : l([
                  "Syncing / waiting for connection",
                  "កំពុងធ្វើសមកាលកម្ម / រង់ចាំការតភ្ជាប់",
                ])}
        </strong>
        {blocked ? (
          <>
            {!expired && (
              <>
                <b className="sync-reason">
                  {reason ? l(reason) : state.error}
                </b>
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
                    "The server refused this change, so it was not applied. Download a copy first; after loading the server version, do the work again if it is still needed.",
                    "ម៉ាស៊ីនមេមិនទទួលការកែប្រែនេះទេ ដូច្នេះវាមិនត្រូវបានអនុវត្តទេ។ សូមទាញយកវាទុកជាឯកសារជាមុន រួចទាញយកទិន្នន័យពីម៉ាស៊ីនមេ។ បើនៅត្រូវការ សូមធ្វើការកែប្រែម្ដងទៀត។",
                  ])}
            </p>
            {waitingLine}
          </>
        ) : (
          <>
            <p>{reason ? l(reason) : state.error}</p>
            {waitingLine}
          </>
        )}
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
          ) : blocked ? (
            <>
              <button className="btn btn-primary" onClick={download}>
                {l(["Download pending work", "ទាញយកការងាររង់ចាំ"])}
              </button>
              <button
                className="btn btn-default"
                onClick={() => void loadServer()}
              >
                {l(["Load server version", "ទាញយកពីម៉ាស៊ីនមេ"])}
              </button>
            </>
          ) : (
            <>
              <button className="btn btn-default" onClick={download}>
                {l(["Download pending work", "ទាញយកការងាររង់ចាំ"])}
              </button>
              <button className="btn btn-primary" onClick={() => void flush()}>
                {l(["Retry", "ព្យាយាមម្ដងទៀត"])}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
