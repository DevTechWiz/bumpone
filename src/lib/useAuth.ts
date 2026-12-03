'use client';

import { useState, useEffect, useCallback } from 'react';
import { User } from '@supabase/supabase-js';
import { createClient } from './supabase/client';

export interface PublicUserProfile {
  id: string;
  handle: string;
  display_name?: string;
  avatar_url?: string;
  bio?: string;
  website?: string;
  twitter?: string;
  github?: string;
}

const AUTH_CHANNEL_NAME = 'bumpone-auth';

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<PublicUserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchProfile = useCallback(async (userId: string) => {
    try {
      const supabase = createClient();
      const res = await supabase
        .from('users')
        .select('id, handle, display_name, avatar_url, bio, website, twitter, github')
        .eq('id', userId)
        .maybeSingle();

      if (res.data?.handle) {
        setProfile(res.data as PublicUserProfile);
        return res.data as PublicUserProfile;
      }

      // If user profile is not in public.users yet, trigger sync endpoint
      const syncRes = await fetch('/api/auth/sync', { method: 'POST' });
      if (syncRes.ok) {
        const synced = await syncRes.json();
        if (synced?.user?.handle) {
          setProfile(synced.user as PublicUserProfile);
          return synced.user as PublicUserProfile;
        }
      }
    } catch (e) {
      console.warn('Failed to load profile in useAuth:', e);
    }
    return null;
  }, []);

  useEffect(() => {
    let channel: BroadcastChannel | null = null;

    try {
      const supabase = createClient();

      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
        channel.onmessage = (msg) => {
          if (msg.data?.type === 'SIGNED_OUT') {
            setUser(null);
            setProfile(null);
            setLoading(false);
          } else if (msg.data?.type === 'SIGNED_IN') {
            supabase.auth.getUser().then(({ data, error }) => {
              if (!error && data?.user) {
                setUser(data.user);
                fetchProfile(data.user.id);
              }
            }).catch(() => {});
          }
        };
      }

      // Check current session
      supabase.auth.getUser().then(({ data, error }) => {
        if (!error && data?.user) {
          setUser(data.user);
          fetchProfile(data.user.id);
        } else {
          setProfile(null);
        }
        setLoading(false);
      }).catch(() => {
        setLoading(false);
      });

      // Listen for auth events (sign in, sign out, token refresh)
      const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
        const currentUser = session?.user ?? null;
        setUser(currentUser);
        if (currentUser) {
          fetchProfile(currentUser.id);
          if (event === 'SIGNED_IN') {
            channel?.postMessage({ type: 'SIGNED_IN' });
          }
        } else {
          setProfile(null);
          if (event === 'SIGNED_OUT') {
            channel?.postMessage({ type: 'SIGNED_OUT' });
          }
        }
        setLoading(false);
      });

      return () => {
        subscription.unsubscribe();
        channel?.close();
      };
    } catch {
      channel?.close();
      setLoading(false);
    }
  }, [fetchProfile]);

  const signOut = useCallback(async () => {
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      setUser(null);
      setProfile(null);
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel(AUTH_CHANNEL_NAME);
        ch.postMessage({ type: 'SIGNED_OUT' });
        ch.close();
      }
    } catch (err) {
      console.error('Sign out error:', err);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (user?.id) {
      return await fetchProfile(user.id);
    }
    return null;
  }, [user?.id, fetchProfile]);

  return { user, profile, loading, signOut, refreshProfile };
}
