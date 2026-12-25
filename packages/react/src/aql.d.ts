import type { ReactElement, ReactNode } from "react";
import type { Query } from "@graindoc/client/database";
import type { Session } from "@graindoc/client/session";
export function QueryProvider(props: { session: Session; children?: ReactNode }): ReactElement;
export function useQuery<Row>(query: Query<Row>): Row[];
