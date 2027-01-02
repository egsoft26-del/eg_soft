import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// الوحدات الأساسية للتحويل ثابتة: كيلو<->جرام، لتر<->مل.
// أربع وحدات أساسية بس: جرام/كيلو جرام (1000 جم = 1 كجم)، مللي/لتر (1000 مل = 1 لتر).
export const BASE_UNITS = ['جرام', 'كيلو جرام', 'لتر', 'مللي']

// قائمة الوحدات المشتركة: الأساسية + وحدات المستخدم اللي اتسجلت في جدول inventory_units
// + أي وحدة مستخدمة فعلاً على خامة في المخزن. أي وحدة جديدة بتظهر في كل الشاشات.
let shared: string[] = []
let loaded = false
const listeners = new Set<(units: string[]) => void>()
const publish = (next: string[]) => {
  shared = Array.from(new Set([...BASE_UNITS, ...next.map(u => String(u || '').trim()).filter(Boolean)]))
  listeners.forEach(listener => listener(shared))
}

export const loadUnits = async () => {
  if (!supabase) return shared
  const [unitsResult, itemsResult] = await Promise.all([
    supabase.from('inventory_units').select('name'),
    supabase.from('inventory_items').select('base_unit'),
  ])
  const names = [
    ...((unitsResult.error ? [] : unitsResult.data) || []).map((row: { name?: string }) => row.name || ''),
    ...((itemsResult.error ? [] : itemsResult.data) || []).map((row: { base_unit?: string }) => row.base_unit || ''),
  ]
  loaded = true
  publish(names)
  return shared
}

export const addUnit = async (name: string): Promise<{ ok: boolean; message?: string }> => {
  const clean = String(name || '').trim()
  if (!clean) return { ok: false, message: 'اكتب اسم الوحدة.' }
  if (BASE_UNITS.includes(clean)) return { ok: true }
  if (!supabase) return { ok: false, message: 'قاعدة البيانات غير متصلة.' }
  const restaurant = await supabase.from('restaurants').select('id').order('is_active', { ascending: false }).limit(1).maybeSingle()
  if (restaurant.error || !restaurant.data?.id) return { ok: false, message: 'بيانات المطعم غير متاحة.' }
  const result = await supabase.from('inventory_units').insert({ restaurant_id: restaurant.data.id, name: clean })
  // موجودة بالفعل: مش خطأ، بتظهر في القايمة على طول.
  if (result.error && !/duplicate|unique/i.test(result.error.message || '')) return { ok: false, message: result.error.message }
  publish([...shared, clean])
  return { ok: true }
}

export const useUnits = () => {
  const [units, setUnits] = useState<string[]>(shared.length ? shared : BASE_UNITS)
  useEffect(() => {
    listeners.add(setUnits)
    if (!loaded) void loadUnits()
    else setUnits(shared)
    return () => { listeners.delete(setUnits) }
  }, [])
  return units
}
