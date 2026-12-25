// What the store itself sold, by where it was sent. No ad platform has a say in these numbers.
export interface Sold { readonly day: string; readonly region: string; readonly sales: number }

export interface Sales {
  /**
   * Sales in every region for each whole day from the first up to, not including, the last.
   * Leaves out company and bulk orders: one of those can outweigh a region's whole month.
   */
  readonly sold: (from: Date, to: Date) => Promise<readonly Sold[]>;
}
