// src/ui/useShop.ts
import { useSyncExternalStore } from "react";
import { ShopSession, type Snapshot } from "../sim/shop";

export const shop = new ShopSession();

export const useSnapshot = (): Snapshot => useSyncExternalStore(shop.subscribe, shop.getSnapshot);
