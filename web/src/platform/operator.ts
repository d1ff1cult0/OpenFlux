/**
 * Operator identity for the legal notice and privacy contact. Configured per
 * deployment through environment variables; never hard-coded. EU law (e.g.
 * the Digital Services Act and national e-commerce rules) requires public
 * websites to identify their operator; the person deploying OpenFlux is that
 * operator, not the OpenFlux project.
 */
export interface Operator {
  name: string | null;
  address: string | null;
  email: string | null;
  extra: string | null;
}

export function operator(): Operator {
  const v = (k: string) => process.env[k]?.trim() || null;
  return {
    name: v("OPENFLUX_OPERATOR_NAME"),
    address: v("OPENFLUX_OPERATOR_ADDRESS"),
    email: v("OPENFLUX_OPERATOR_EMAIL"),
    extra: v("OPENFLUX_OPERATOR_EXTRA"),
  };
}
