package com.shu.auth.infrastructure.config;

import com.shu.auth.application.port.out.PasswordHasher;
import com.shu.auth.domain.model.Role;
import com.shu.auth.domain.model.User;
import com.shu.auth.domain.repository.UserRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

import java.util.UUID;

@Component
public class DefaultModeratorInitializer implements ApplicationRunner {
    private final UserRepository users;
    private final PasswordHasher passwords;
    private final String email;
    private final String password;

    public DefaultModeratorInitializer(
            UserRepository users,
            PasswordHasher passwords,
            @Value("${app.auth.default-moderator.email:moderator@shu.local}") String email,
            @Value("${app.auth.default-moderator.password:moderator123}") String password) {
        this.users = users;
        this.passwords = passwords;
        this.email = email;
        this.password = password;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (email == null || password == null) {
            return;
        }
        String normalizedEmail = email.trim().toLowerCase();
        if (normalizedEmail.isBlank() || password.isBlank() || password.length() < 6) {
            return;
        }
        if (users.findByEmail(normalizedEmail).isEmpty()) {
            UUID id = UUID.randomUUID();
            users.save(new User(
                    id,
                    normalizedEmail,
                    passwords.hash(password),
                    Role.MODERATOR,
                    "Модератор",
                    User.defaultPublicId(id),
                    null));
        }
    }
}
