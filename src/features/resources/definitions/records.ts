import type { Label } from "@/i18n";
import { getRows } from "@/data/collections";
import {
  PERMISSIONS_KEY,
  type GroupPermissionMap,
} from "@/features/settings/permissions";
import { makeId } from "@/lib/format";
import { readStored } from "@/lib/store";
import { currentUsername, prepareUser, type UserError } from "@/lib/auth";
import {
  isSellingBranch,
  sellingBranchIds,
} from "@/features/settings/branch-tree";
import type { Row } from "@/data/types";

/** Branch ids a branch-limited manager may assign users to (null = all). */
function managerBranchScopeIds(): string[] | null {
  const branches = getRows("branches");
  const me = getRows("users").find(
    (row) => String(row.username ?? "") === currentUsername(),
  );
  if (!me) return null;
  const group = getRows("userGroups").find(
    (row) =>
      row.id === me.groupId ||
      String(row.description ?? "") === String(me.group ?? "") ||
      String(row.name ?? "") === String(me.group ?? ""),
  );
  if (String(group?.name ?? me.group ?? "").toLowerCase() === "owner")
    return null;
  const saved = readStored<GroupPermissionMap>(PERMISSIONS_KEY, {});
  const permissions = group ? (saved[String(group.id)] ?? {}) : {};
  if (permissions["branches.all"]) return null;
  const ticks = Object.entries(permissions)
    .filter(
      ([key, on]) =>
        on && key.startsWith("branches.") && key !== "branches.all",
    )
    .map(([key]) => key.slice("branches.".length));
  if (ticks.length) return sellingBranchIds(ticks, branches);
  const ownBranch = String(me.branch ?? "")
    .trim()
    .toLowerCase();
  if (!ownBranch) return null;
  const own = branches.find(
    (row) =>
      String(row.name ?? "").trim().toLowerCase() === ownBranch,
  );
  return own ? sellingBranchIds([String(own.id)], branches) : [];
}

const USER_ERRORS: Record<UserError, Label> = {
  usernameTaken: [
    "This username is already used",
    "ឈ្មោះគណនីនេះត្រូវបានប្រើរួចហើយ",
  ],
  passwordRequired: [
    "Enter a password for the new user",
    "សូមបញ្ចូលពាក្យសម្ងាត់សម្រាប់អ្នកប្រើថ្មី",
  ],
  passwordShort: [
    "Password must be at least 6 characters",
    "ពាក្យសម្ងាត់ត្រូវមានយ៉ាងហោចណាស់ 6 តួ",
  ],
};

const USER_SAVE_ERRORS = {  forbidden: [
    "You do not have permission to change this account.",
    "អ្នកគ្មានសិទ្ធិកែគណនីនេះទេ។",
  ],
  refused: [
    "The details were refused (the username may already be taken).",
    "ព័ត៌មានត្រូវបានបដិសេធ (ឈ្មោះគណនីអាចមានរួចហើយ)។",
  ],
  offline: [
    "Could not reach the server. Check the connection and try again.",
    "មិនអាចភ្ជាប់ទៅម៉ាស៊ីនមេបានទេ។ សូមពិនិត្យអ៊ីនធឺណិត ហើយព្យាយាមម្តងទៀត។",
  ],
  password: [
    "The details were saved, but the password was not changed. Try again.",
    "ព័ត៌មានបានរក្សាទុក ប៉ុន្តែពាក្យសម្ងាត់មិនបានប្តូរទេ។ សូមព្យាយាមម្តងទៀត។",
  ],
} satisfies Record<string, Label>;

const saveError = (status: number): Label =>
  status === 403
    ? USER_SAVE_ERRORS.forbidden
    : status === 422
      ? USER_SAVE_ERRORS.refused
      : USER_SAVE_ERRORS.offline;

/**
 * Account saves go through the users API, never the workspace collections:
 * the password travels once in the request body and is stored as a bcrypt
 * hash by the server, so no plaintext reaches localStorage or a backup.
 */
async function saveUserAccount(
  input: Record<string, unknown>,
  existing?: Row,
): Promise<Label | void> {
  const prepared = await prepareUser(input, existing);
  if ("error" in prepared) return USER_ERRORS[prepared.error];
  const { values, password } = prepared;
  const group = String(values.group ?? "");
  const groupId = String(
    getRows("userGroups").find(
      (row) =>
        String(row.description ?? "") === group ||
        String(row.name ?? "") === group,
    )?.id ?? "",
  );
  if (!groupId) return USER_SAVE_ERRORS.refused;
  const body = {
    firstName: values.firstName ?? "",
    lastName: values.lastName ?? "",
    username: values.username,
    email: values.email ?? "",
    phone: values.phone ?? "",
    branch: values.branch ?? "",
    groupId,
    status: values.status ?? "active",
  };
  const send = (url: string, method: string, payload: unknown) =>
    fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  try {
    if (!existing) {
      const response = await send("/api/backend/users", "POST", {
        ...body,
        id: makeId(),
        password,
      });
      return response.ok ? undefined : saveError(response.status);
    }
    const response = await send(
      `/api/backend/users/${existing.id}`,
      "PATCH",
      body,
    );
    if (!response.ok) return saveError(response.status);
    if (password) {
      const changed = await send(
        `/api/backend/users/${existing.id}/password`,
        "PUT",
        { password },
      );
      if (!changed.ok) return USER_SAVE_ERRORS.password;
    }
  } catch {
    return USER_SAVE_ERRORS.offline;
  }
}
import type { ResourceDef } from "../types";
import { col, field, nextCode, required } from "./helpers";

const YES: [string, Label][] = [
  ["active", ["Active", "សកម្ម"]],
  ["inactive", ["Inactive", "អសកម្ម"]],
];

const customerColumns = [
  col("code", "Code", "កូដ"),
  col("company", "Company", "ក្រុមហ៊ុន"),
  col("name", "Name", "ឈ្មោះ"),
  col("phone", "Phone", "ទូរស័ព្ទ"),
  col("email", "Email Address", "អ៊ីមែល"),
  col("customerGroup", "Customer Group", "ក្រុមអតិថិជន"),
  col("priceGroup", "Price Group", "ក្រុមតម្លៃ"),
  col("awardPoints", "Award Points", "ពិន្ទុរង្វាន់", "number"),
];

const customerFields = [
  required("customerGroup", "Customer Group", "ក្រុមអតិថិជន", {
    type: "select",
    options: [["VIP", ["VIP", "VIP"]]],
    collection: { name: "customerGroups", field: "name" },
  }),
  field("priceGroup", "Price Group", "ក្រុមតម្លៃ", {
    type: "select",
    collection: { name: "priceGroups", field: "name" },
  }),
  required("code", "Code", "កូដ", {
    default: nextCode("customerPrefix", "CUS"),
  }),
  required("name", "Name", "ឈ្មោះ"),
  required("phone", "Phone", "ទូរស័ព្ទ", { type: "tel" }),
  field("email", "Email Address", "អ៊ីមែល", { type: "email" }),
  field("company", "Company", "ក្រុមហ៊ុន"),
  field("address", "Address", "អាសយដ្ឋាន"),
];

const customerResource: ResourceDef = {
  id: "people/customers",
  collection: "customers",
  title: ["Customers", "អតិថិជន"],
  noun: ["Customer", "អតិថិជន"],
  icon: "users",
  columns: customerColumns,
  fields: customerFields,
};

export const recordResources: ResourceDef[] = [
  // Inventory
  {
    id: "inventory/product-rewards",
    collection: "productRewards",
    title: ["Product Rewards", "រង្វាន់មុខទំនិញ"],
    noun: ["Reward", "រង្វាន់"],
    icon: "filter",
    columns: [
      col("image", "Image", "រូបភាព", "image", { sortable: false, width: 70 }),
      col("code", "Code", "កូដ", undefined, { align: "center" }),
      col("name", "Name", "ឈ្មោះ", undefined, { align: "center" }),
      col("type", "Type", "ប្រភេទ", undefined, { align: "center" }),
      col("points", "Award Point", "ពិន្ទុរង្វាន់", "number", {
        align: "center",
      }),
    ],
    fields: [
      required("code", "Code", "កូដ", {
        default: (rows) => `RW${String(rows.length + 1).padStart(3, "0")}`,
      }),
      required("name", "Name", "ឈ្មោះ"),
      field("image", "Image", "រូបភាព", {
        type: "image",
        imageFolder: "products",
        full: true,
      }),
      required("type", "Type", "ប្រភេទ", {
        type: "select",
        options: [
          ["standard", ["Standard", "ស្តង់ដារ"]],
          ["service", ["Service", "សេវា"]],
        ],
      }),
      required("points", "Award Point", "ពិន្ទុរង្វាន់", { type: "number" }),
    ],
  },
  // Sales
  {
    id: "sales/member-cards",
    collection: "memberCards",
    prepare: (values, existing) => {
      const cardNo = String(values.cardNo ?? "").trim();
      if (
        !cardNo ||
        getRows("memberCards").some(
          (row) =>
            row.id !== existing?.id &&
            String(row.cardNo).trim().toLowerCase() === cardNo.toLowerCase(),
        )
      ) {
        return {
          error: ["Enter a unique Card ID.", "សូមបញ្ចូលលេខកាតដែលមិនស្ទួន។"],
        };
      }
      const phone = (value: unknown) =>
        String(value ?? "").replace(/[\s().-]/g, "");
      const customerId =
        existing?.customerId && values.customer === existing.customer
          ? existing.customerId
          : getRows("customers").find(
              (row) =>
                phone(row.phone) && phone(row.phone) === phone(values.customer),
            )?.id;
      return { values: { ...values, cardNo, customerId: customerId ?? "" } };
    },
    title: ["Member Cards", "កាតសមាជិក"],
    noun: ["Member Card", "កាតសមាជិក"],
    icon: "card",
    rowActions: "icons",
    columns: [
      col("cardNo", "Card ID", "លេខកាត", undefined, {
        filter: "phone",
        filterLabel: ["Card ID or Phone Number", "លេខកាត ឬលេខទូរស័ព្ទ"],
        filterValue: (row) => `${row.cardNo ?? ""}|${row.customer ?? ""}`,
      }),
      col("awardPoints", "Award Points", "ពិន្ទុរង្វាន់", "number"),
      col("spent", "Total Spent", "ចំណាយសរុប", "money"),
      col("createdBy", "Created by", "បង្កើតដោយ"),
      col("customer", "Phone Number", "លេខទូរស័ព្ទ", undefined, {
        filter: false,
      }),
      col("expiry", "Expiry", "ផុតកំណត់", "date"),
    ],
    formColumns: 1,
    fields: [
      required("cardNo", "Card ID", "លេខកាត", {
        default: (rows) => String(rows.length + 1).padStart(5, "0"),
      }),
      required("customer", "Customer", "អតិថិជន", {
        type: "select",
        collection: {
          name: "customers",
          field: "phone",
          labelField: "name",
        },
      }),
      required("awardPoints", "Award Points", "ពិន្ទុរង្វាន់", {
        type: "number",
        default: 0,
      }),
      field("spent", "Total Spent", "ចំណាយសរុប", {
        type: "money",
        default: 0,
      }),
      field("expiry", "Expiry Date", "ថ្ងៃផុតកំណត់", { type: "date" }),
      field("createdBy", "Created by", "បង្កើតដោយ", {
        default: () => currentUsername(),
      }),
    ],
  },
  // People
  customerResource,
  {
    ...customerResource,
    id: "people/customer-vip",
    title: ["Customer VIP", "អតិថិជន VIP"],
    noun: ["VIP Customer", "អតិថិជន VIP"],
    filterRows: (row) =>
      String(row.customerGroup ?? "").trim().toLowerCase() === "vip",
    fields: customerFields.map((field) =>
      field.key === "customerGroup"
        ? { ...field, default: "VIP" }
        : field,
    ),
    prepare: (values) => ({
      values: { ...values, customerGroup: "VIP" },
    }),
  },
  {
    id: "people/suppliers",
    collection: "suppliers",
    title: ["Suppliers", "អ្នកផ្គត់ផ្គង់"],
    noun: ["Supplier", "អ្នកផ្គត់ផ្គង់"],
    icon: "users",
    columns: [
      col("company", "Company", "ក្រុមហ៊ុន"),
      col("name", "Name", "ឈ្មោះ"),
      col("email", "Email Address", "អ៊ីមែល"),
      col("phone", "Phone", "ទូរស័ព្ទ"),
      col("city", "City", "ទីក្រុង"),
      col("country", "Country", "ប្រទេស"),
    ],
    fields: [
      required("company", "Company", "ក្រុមហ៊ុន"),
      required("name", "Name", "ឈ្មោះ"),
      required("phone", "Phone", "ទូរស័ព្ទ", { type: "tel" }),
      field("email", "Email Address", "អ៊ីមែល", { type: "email" }),
      field("city", "City", "ទីក្រុង"),
      field("country", "Country", "ប្រទេស", { default: "Cambodia" }),
    ],
  },
  {
    id: "people/users",
    collection: "users",
    title: ["Users", "អ្នកប្រើប្រាស់"],
    noun: ["User", "អ្នកប្រើប្រាស់"],
    icon: "user",
    columns: [
      col("firstName", "First Name", "នាមខ្លួន"),
      col("lastName", "Last Name", "នាមត្រកូល"),
      col("username", "Username", "ឈ្មោះគណនី"),
      col("email", "Email Address", "អ៊ីមែល"),
      col("group", "Group", "ក្រុម", undefined, { filter: "chips" }),
      col("branch", "Branch", "សាខា", undefined, {
        value: (row) => row.branch || "All branches / គ្រប់សាខា",
      }),
      col("status", "Status", "ស្ថានភាព", "status", { filter: "chips" }),
    ],
    filterFrom: { branch: "branches" },
    fields: [
      required("firstName", "First Name", "នាមខ្លួន"),
      required("lastName", "Last Name", "នាមត្រកូល"),
      required("username", "Username", "ឈ្មោះគណនី"),
      required("email", "Email Address", "អ៊ីមែល", { type: "email" }),
      required("group", "Group", "ក្រុម", {
        type: "select",
        collection: { name: "userGroups", field: "description" },
      }),
      // The branch the user works at; the POS sells for this branch.
      // Empty = all branches (the POS then uses its default branch).
      // Group Permissions → Branch Access ticks limit the choices.
      field("branch", "Branch", "សាខា", {
        type: "select",
        emptyLabel: ["All branches", "គ្រប់សាខា"],
        collection: {
          name: "branches",
          field: "name",
          filter: (row, values) => {
            if (isSellingBranch(row) === false) return false;
            const managerScope = managerBranchScopeIds();
            if (managerScope !== null && !managerScope.includes(String(row.id)))
              return false;
            const group = getRows("userGroups").find(
              (candidate) =>
                String(candidate.description ?? "") === String(values.group ?? ""),
            );
            if (!group) return true;
            const saved = readStored<GroupPermissionMap>(PERMISSIONS_KEY, {});
            const permissions = saved[String(group.id)] ?? {};
            if (permissions["branches.all"]) return true;
            const ticks = Object.entries(permissions)
              .filter(
                ([key, on]) =>
                  on && key.startsWith("branches.") && key !== "branches.all",
              )
              .map(([key]) => key.slice("branches.".length));
            if (!ticks.length) return true;
            return sellingBranchIds(ticks, getRows("branches")).includes(
              String(row.id),
            );
          },
        },
      }),
      required("status", "Status", "ស្ថានភាព", {
        type: "select",
        options: YES,
        default: "active",
      }),
      field(
        "password",
        "Password (new users; leave blank to keep)",
        "ពាក្យសម្ងាត់ (ទុកទទេដើម្បីរក្សាដដែល)",
        { type: "password", full: true },
      ),
    ],
    prepare: async (values, existing) => {
      const result = await prepareUser(values, existing);
      if ("values" in result) return result;
      return { error: USER_ERRORS[result.error] };
    },
    remoteSave: saveUserAccount,
  },
];
