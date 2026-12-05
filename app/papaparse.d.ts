declare module 'papaparse' {
  export function parse(text: string, options: { skipEmptyLines: boolean | 'greedy' }): {
    data: string[][];
    errors: { type: string; code: string; message: string; row?: number }[];
  };
}
