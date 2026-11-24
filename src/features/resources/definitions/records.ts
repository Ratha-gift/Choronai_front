import type { Label } from "@/i18n";
import { getRows } from "@/data/collections";
import {
  PERMISSIONS_KEY,
  type GroupPermissionMap,
} from "@/features/settings/permissions";
import { readStored } from "@/lib/store";
import { currentUsername, prepareUser, type UserError } from "@/lib/auth";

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
      field("spent", "Total Spent (៛)", "ចំណាយសរុប (៛)", {
        type: "number",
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
            const group = getRows("userGroups").find(
              (candidate) =>
                String(candidate.description ?? "") === String(values.group ?? ""),
            );
            if (!group) return true;
            const saved = readStored<GroupPermissionMap>(PERMISSIONS_KEY, {});
            const ticks = Object.entries(saved[String(group.id)] ?? {})
              .filter(
                ([key, on]) =>
                  on && key.startsWith("branches.") && key !== "branches.all",
              )
              .map(([key]) => key.slice("branches.".length));
            return !ticks.length || ticks.includes(String(row.id));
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
    prepare: (values, existing) => {
      const result = prepareUser(values, existing);
      if ("values" in result) return result;
      return { error: USER_ERRORS[result.error] };
    },
  },
];
