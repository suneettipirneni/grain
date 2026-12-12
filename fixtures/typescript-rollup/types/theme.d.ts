/** @public */
export interface Theme {
  visible: string;
  /** @beta */
  beta: number;
  /** @alpha */
  trial: boolean;
  /** @internal */
  _implementation: string;
}

/** @public */
export declare enum Mode {
  Light = 1,
  /** @beta */
  Dark = 2,
  Auto = 3,
}

/** @public */
export declare namespace Mode {
  export function parse(display: string): Mode;
}
