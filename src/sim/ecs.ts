/**
 * ECS-lite stub — parallel typed arrays keyed by entity index.
 * Full systems land in later phases; Phase 0 only needs free-floating bodies.
 */

export type EntityId = number;

export class EntityStore {
  private nextId = 1;
  private freeList: EntityId[] = [];
  private alive = new Set<EntityId>();

  create(): EntityId {
    const id = this.freeList.pop() ?? this.nextId++;
    this.alive.add(id);
    return id;
  }

  destroy(id: EntityId): void {
    if (!this.alive.delete(id)) return;
    this.freeList.push(id);
  }

  has(id: EntityId): boolean {
    return this.alive.has(id);
  }

  ids(): IterableIterator<EntityId> {
    return this.alive.values();
  }

  get size(): number {
    return this.alive.size;
  }
}
