// Firestore has one database per project here; DB_ID is kept so the data
// layer keeps the (database, collection, id) call shape used across services.
export const DB_ID = "appibrium_studio";

export const COLLECTIONS = {
  CLIENTS:            "clients",
  CONTACTS:           "contacts",
  PROJECTS:           "projects",
  PROPOSALS:          "proposals",
  INVOICES:           "invoices",
  INVOICE_ITEMS:      "invoice_items",
  TRANSACTIONS:       "transactions",
  FILES_METADATA:     "files_metadata",
  NOTES:              "notes",
  NOTIFICATIONS:      "notifications",
  SMS_LOGS:           "sms_logs",
  WORKSPACE_SETTINGS: "workspace_settings",
  QUOTES:             "quotes",
  LETTERS:            "letters",
  PEOPLE:             "people",
  ENGAGEMENTS:        "engagements",
} as const;
