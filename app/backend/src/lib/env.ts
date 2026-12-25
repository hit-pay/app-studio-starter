/** Studio gives every app these settings. Without a project id the app runs on its own, with an invented business. */
export const {
  STUDIO_PROJECT_ID, STUDIO_API_URL, STUDIO_WEB_URL, STUDIO_MODE, DATABASE_URL, DATABASE_AUTH_TOKEN, PORT,
} = process.env

export const inStudio = Boolean(STUDIO_PROJECT_ID)
/** A draft can only read from connected services. */
export const isDraft = STUDIO_MODE !== 'live'
