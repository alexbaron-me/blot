declare module 'utif' {
  export interface IFD {
    width: number;
    height: number;
    isLE: boolean;
    data: Uint8Array;
    [tag: `t${number}`]: unknown;
  }

  const UTIF: {
    decode(buffer: ArrayBuffer): IFD[];
    decodeImage(buffer: ArrayBuffer, ifd: IFD, ifds?: IFD[]): void;
    toRGBA8(ifd: IFD): Uint8Array;
  };

  export default UTIF;
}
