/** A title in the library catalog.
 * @public
 */
export interface Book {
  /** Title printed on the cover.
   * @public
   */
  title: string;
}

/** Find a book by its catalog number. See {@link Book} for the returned record.
 * @public
 */
export declare function findBook(id: number): Book;
/** Find a book by its ISBN.
 * @example
 * ```ts
 * const paperback: Book = { title: "Book" };
 * ```
 * @public
 */
export declare function findBook(isbn: string): Book;
