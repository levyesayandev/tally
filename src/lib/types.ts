export type Id = string
export type SplitType = 'equal' | 'exact' | 'percent' | 'shares' | 'adjust' | 'items'

export interface Person {
  id: Id; name: string; email: string | null; currency: string
  registered: boolean; invite_token: string | null; invited_by_me: boolean | null
}
export type GroupType = 'home' | 'trip' | 'couple' | 'other'
export interface Group {
  id: Id; name: string; type: GroupType; currency: string; simplify: boolean
  notes: string; invite_token: string; created_at: string; members: Id[]
}
export interface Party { person: Id; paid: number; owed: number }
export interface Item { name: string; amount: string; people: Id[] }
/** What the user typed in the split form, kept so that editing shows it again. */
export interface SplitInput { values?: Record<Id, string>; items?: Item[]; /** People left out of an equal or adjusted split. */ out?: Id[] }
export interface Expense {
  id: Id; group_id: Id | null; description: string; amount: number; currency: string
  category: string; date: string; notes: string; is_payment: boolean
  split_type: SplitType; split: SplitInput | null
  original_amount: number | null; original_currency: string | null
  created_by: Id | null; updated_by: Id | null
  created_at: string; updated_at: string; deleted_at: string | null
  parties: Party[]
}
export interface Comment { id: Id; expense_id: Id; person_id: Id; body: string; created_at: string }
export interface Change { field: string; from?: string | number; to?: string | number; from_currency?: string; to_currency?: string }
export interface Activity {
  id: number; actor_id: Id | null; kind: string; group_id: Id | null; expense_id: Id | null
  data: {
    description?: string; amount?: number; currency?: string; is_payment?: boolean; group?: string | null
    from?: string; to?: string; person?: string; self?: boolean; body?: string; changes?: Change[]
  }
  created_at: string
}
export interface State {
  me: Id; version: number; friends: Id[]; people: Person[]; groups: Group[]
  expenses: Expense[]; comments: Comment[]; activity: Activity[]
}
