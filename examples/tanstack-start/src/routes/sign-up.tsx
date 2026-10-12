import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { authClient } from '../lib/auth-client'

export const Route = createFileRoute('/sign-up')({ component: SignUp })

function SignUp() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)

  return (
    <form
      className="form"
      data-testid="sign-up-form"
      onSubmit={async (event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const { error: failure } = await authClient.signUp.email({
          name: String(data.get('name')),
          email: String(data.get('email')),
          password: String(data.get('password')),
        })
        if (failure) setError(failure.message ?? 'Sign-up failed')
        else await router.navigate({ to: '/' })
      }}
    >
      <h1>Sign up</h1>
      <label>
        Name
        <input name="name" required />
      </label>
      <label>
        Email
        <input name="email" type="email" required />
      </label>
      <label>
        Password
        <input name="password" type="password" minLength={8} required />
      </label>
      {error ? <p className="error">{error}</p> : null}
      <button type="submit">Create account</button>
    </form>
  )
}
