import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { authClient } from '../lib/auth-client'

export const Route = createFileRoute('/sign-in')({ component: SignIn })

function SignIn() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)

  return (
    <form
      className="form"
      data-testid="sign-in-form"
      onSubmit={async (event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const { error: failure } = await authClient.signIn.email({
          email: String(data.get('email')),
          password: String(data.get('password')),
        })
        if (failure) setError(failure.message ?? 'Sign-in failed')
        else await router.navigate({ to: '/' })
      }}
    >
      <h1>Sign in</h1>
      <label>
        Email
        <input name="email" type="email" required />
      </label>
      <label>
        Password
        <input name="password" type="password" required />
      </label>
      {error ? <p className="error">{error}</p> : null}
      <button type="submit">Sign in</button>
    </form>
  )
}
