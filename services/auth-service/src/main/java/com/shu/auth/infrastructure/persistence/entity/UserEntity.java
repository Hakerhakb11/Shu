package com.shu.auth.infrastructure.persistence.entity;

import com.shu.auth.domain.model.Role;
import jakarta.persistence.*;
import java.util.UUID;

@Entity
@Table(name = "users")
public class UserEntity {
    @Id
    @Column(nullable = false)
    private UUID id;

    @Column(nullable = false, unique = true)
    private String email;

    @Column(name = "password_hash", nullable = false)
    private String passwordHash;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private Role role;

    @Column(name = "display_name", nullable = false, length = 100)
    private String displayName;

    @Column(name = "public_id", nullable = false, unique = true, length = 32)
    private String publicId;

    @Column(name = "avatar_url", columnDefinition = "TEXT")
    private String avatarUrl;

    protected UserEntity() {}

    public UserEntity(
            UUID id,
            String email,
            String passwordHash,
            Role role,
            String displayName,
            String publicId,
            String avatarUrl) {
        this.id = id;
        this.email = email;
        this.passwordHash = passwordHash;
        this.role = role;
        this.displayName = displayName;
        this.publicId = publicId;
        this.avatarUrl = avatarUrl;
    }

    public UUID getId() { return id; }
    public String getEmail() { return email; }
    public String getPasswordHash() { return passwordHash; }
    public Role getRole() { return role; }
    public String getDisplayName() { return displayName; }
    public String getPublicId() { return publicId; }
    public String getAvatarUrl() { return avatarUrl; }
}
