/**
 * The units and the "per" words the firm uses.
 *
 * They lived inside the product form, which was the only place that offered
 * them. Now the counter also picks a unit when putting a line on a bill, and
 * two lists that are meant to be the same list are two lists that will stop
 * being the same.
 *
 * Not a closed set: a unit imported from their own spreadsheet may be
 * something not written here, and both screens keep whatever is already on
 * the row rather than forcing it to the nearest one in this list.
 */
export const UNITS = ['No', 'Nos', 'Set', 'Ltrs', 'Kg', 'Mtr', 'Pair', 'Box']

export const PERS = ['Each', 'Set', 'Ltr', 'Kg', 'Mtr', 'Box']

/**
 * The list to show in a dropdown, with whatever the row already has put in
 * front of it if it is not one of the usual ones. Without this, opening a
 * line whose unit came from their spreadsheet would silently change it to
 * the first entry the moment the form was saved.
 */
export const unitChoices = (current?: string): string[] => {
  const u = (current ?? '').trim()
  return u && !UNITS.includes(u) ? [u, ...UNITS] : UNITS
}
