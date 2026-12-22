/**
 * Registering signs the person in with a sign-in of its own.
 *
 * The server answers a registration the same whether or not the address has
 * an account, so its answer carries no sign-in. The page then signs in with
 * what was typed; when that does not work it is told to ask for a sign-in,
 * and never why.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

const { service } = vi.hoisted(() => ({
  service: { register: vi.fn(), login: vi.fn(), getCurrentUser: vi.fn(), logout: vi.fn() },
}));
vi.mock('@/services/auth.service', () => ({ default: service, authService: service }));

import { AuthProvider, useAuth } from '../AuthContext';

const user = { id: 'u1', email: 'a@b.co', displayName: 'Alice', platformRole: 'USER' };
const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

beforeEach(() => {
  vi.resetAllMocks();
  service.getCurrentUser.mockRejectedValue({ response: { status: 401 } });
  service.register.mockResolvedValue({ message: 'Registration received.' });
});

async function registering() {
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.loading).toBe(false));
  let outcome: unknown;
  await act(async () => { outcome = await result.current.register('a@b.co', 'pw', 'Alice'); });
  return { result, outcome };
}

it('signs in with what was typed', async () => {
  service.login.mockResolvedValue({ user });
  const { result, outcome } = await registering();
  expect(service.login).toHaveBeenCalledWith('a@b.co', 'pw', false);
  expect(result.current.authenticated).toBe(true);
  expect(outcome).toEqual({});
});

it('asks for a sign-in when that is refused, whatever the reason', async () => {
  service.login.mockRejectedValue({ response: { status: 401, data: { message: 'Invalid email or password' } } });
  const { result, outcome } = await registering();
  expect(result.current.authenticated).toBe(false);
  expect(outcome).toEqual({ signIn: true });
});

it('does not try while an administrator has to approve', async () => {
  service.register.mockResolvedValue({ message: 'x', pendingApproval: true });
  const { outcome } = await registering();
  expect(service.login).not.toHaveBeenCalled();
  expect(outcome).toEqual({ pendingApproval: true });
});
