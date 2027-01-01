/** The token an Authorization header carries, when it carries a bearer token. */
export const bearerOf = (authorization: string | undefined): string | undefined =>
  /^Bearer (\S+)$/iu.exec(authorization ?? "")?.[1];
