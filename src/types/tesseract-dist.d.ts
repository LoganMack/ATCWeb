// The prebuilt ESM file cornerDetect.ts imports has no types of its own (the package's types describe its
// main entry), so this declares just the part of it that code uses.
declare module 'tesseract.js/dist/tesseract.esm.min.js' {
  interface TesseractWorker {
    setParameters(params: Record<string, string>): Promise<unknown>;
    recognize(image: HTMLCanvasElement): Promise<{ data: { text: string } }>;
    terminate(): Promise<unknown>;
  }

  interface TesseractApi {
    createWorker(
      langs: string,
      oem: number,
      options: {
        workerPath?: string;
        workerBlobURL?: boolean;
        logger?: (message: unknown) => void;
      },
      config: Record<string, string>,
    ): Promise<TesseractWorker>;
  }

  export const createWorker: TesseractApi['createWorker'];
  const tesseract: TesseractApi | undefined;
  export default tesseract;
}
