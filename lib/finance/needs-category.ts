type Narrows<Q> = { is(column: string, value: null): Q; neq(column: string, value: string): Q; or(filters: string): Q };

export const needsCategory = <Q extends Narrows<Q>>(query: Q): Q => query.is("category_id", null).neq("kind", "transfer").or("meaning.is.null,meaning.in.(earned,back)");
